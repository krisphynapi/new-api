package controller

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

const tokenPatternScanBatchSize = 500

type accessV2TokenPatternCandidate struct {
	ID   int    `gorm:"column:id"`
	Name string `gorm:"column:name"`
}

// ListAccessV2TokenPatternMatches GET /api/account-access/token-patterns/tokens
//
// The observer cluster is a bounded, recent in-process sample. This endpoint
// independently pages through current, non-deleted database tokens and applies
// the same name normalizer. It intentionally selects no credential columns.
func ListAccessV2TokenPatternMatches(c *gin.Context) {
	kind := service.TokenNamePatternKind(strings.TrimSpace(c.Query("kind")))
	pattern := strings.TrimSpace(c.Query("pattern"))
	query, ok := accessV2TokenPatternCandidateQuery(kind, pattern)
	if !ok {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid token name pattern"))
		return
	}

	page, err := strconv.Atoi(c.DefaultQuery("page", "1"))
	if err != nil || page < 1 {
		page = 1
	}
	if page > 1_000_000 {
		page = 1_000_000
	}
	pageSize, err := strconv.Atoi(c.DefaultQuery("page_size", "50"))
	if err != nil || pageSize < 1 {
		pageSize = 50
	}
	if pageSize > 100 {
		pageSize = 100
	}
	offset := int64(page-1) * int64(pageSize)

	matchingIDs := make([]int, 0, pageSize)
	var total int64
	var cursor int
	for {
		batch := make([]accessV2TokenPatternCandidate, 0, tokenPatternScanBatchSize)
		batchQuery := query.WithContext(c.Request.Context()).Order("t.id DESC").Limit(tokenPatternScanBatchSize)
		if cursor > 0 {
			batchQuery = batchQuery.Where("t.id < ?", cursor)
		}
		if err := batchQuery.Scan(&batch).Error; err != nil {
			common.SysError("access_v2: list token pattern matches failed: " + err.Error())
			common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to load matching tokens"))
			return
		}
		if len(batch) == 0 {
			break
		}
		for _, row := range batch {
			actualKind, actualPattern := service.NormalizeTokenName(row.Name)
			if actualKind != kind || actualPattern != pattern {
				continue
			}
			if total >= offset && len(matchingIDs) < pageSize {
				matchingIDs = append(matchingIDs, row.ID)
			}
			total++
		}
		cursor = batch[len(batch)-1].ID
		if len(batch) < tokenPatternScanBatchSize {
			break
		}
	}
	items := make([]accessV2TokenRow, 0, len(matchingIDs))
	if len(matchingIDs) > 0 {
		if err := model.DB.WithContext(c.Request.Context()).Table("tokens AS t").
			Select("t.id, t.user_id, u.username, u.display_name, t.name, t.status, "+
				"t.remain_quota, t.unlimited_quota, t.used_quota, t.created_time, t.accessed_time").
			Joins("LEFT JOIN users u ON u.id = t.user_id").
			Where("t.deleted_at IS NULL AND t.id IN ?", matchingIDs).
			Order("t.id DESC").Scan(&items).Error; err != nil {
			common.SysError("access_v2: load token pattern details failed: " + err.Error())
			common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to load matching tokens"))
			return
		}
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"items": items, "total": total, "page": page, "page_size": pageSize,
			"kind": kind, "pattern": pattern,
		},
	})
}

// accessV2TokenPatternCandidateQuery narrows the database scan with portable
// SQL predicates. NormalizeTokenName remains the final membership check.
func accessV2TokenPatternCandidateQuery(kind service.TokenNamePatternKind, pattern string) (*gorm.DB, bool) {
	query := model.DB.Table("tokens AS t").
		Select("t.id, t.name").
		Where("t.deleted_at IS NULL")

	switch kind {
	case service.PatternSeparatedPrefix:
		prefixAndSeparator, ok := strings.CutSuffix(pattern, "*")
		if !ok || len(prefixAndSeparator) < 2 {
			return nil, false
		}
		separator := prefixAndSeparator[len(prefixAndSeparator)-1]
		if separator != '_' && separator != '-' && separator != '.' {
			return nil, false
		}
		prefix := prefixAndSeparator[:len(prefixAndSeparator)-1]
		if !tokenPatternSampleMatches(kind, pattern, prefixAndSeparator+"0") {
			return nil, false
		}
		// Normalization can truncate the prefix before appending the original
		// separator. Let NormalizeTokenName check the exact boundary.
		candidate := "%" + escapeTokenPatternLike(prefix) + "%" + escapeTokenPatternLike(string(separator)) + "%"
		query = query.Where("LOWER(t.name) LIKE ? ESCAPE '!'", candidate)
	case service.PatternAlphaNumeric:
		prefix, ok := strings.CutSuffix(pattern, "<num>")
		if !ok || !tokenPatternSampleMatches(kind, pattern, prefix+"00") {
			return nil, false
		}
		query = query.Where("LOWER(t.name) LIKE ? ESCAPE '!'", "%"+escapeTokenPatternLike(strings.ToLower(prefix))+"%")
	case service.PatternPureNumeric:
		lengthText, ok := strings.CutPrefix(pattern, "pure_numeric:")
		length, err := strconv.Atoi(lengthText)
		if !ok || err != nil || length < 1 || length > 12 || strconv.Itoa(length) != lengthText {
			return nil, false
		}
		digitFilters := make([]string, 0, 10)
		digitArgs := make([]any, 0, 10)
		for _, digit := range "0123456789" {
			digitFilters = append(digitFilters, "t.name LIKE ?")
			digitArgs = append(digitArgs, "%"+string(digit)+"%")
		}
		query = query.Where("("+strings.Join(digitFilters, " OR ")+")", digitArgs...)
	case service.PatternSingleChar:
		name, ok := strings.CutPrefix(pattern, "single:")
		if !ok || len(name) != 1 || !tokenPatternSampleMatches(kind, pattern, name) {
			return nil, false
		}
		query = query.Where("LOWER(t.name) LIKE ? ESCAPE '!'", "%"+escapeTokenPatternLike(name)+"%")
	case service.PatternRandomBucket:
		bucketText, initial, ok := strings.Cut(strings.TrimPrefix(pattern, "rand:"), ":")
		bucket, err := strconv.Atoi(bucketText)
		if !ok || err != nil || bucket < 4 || bucket > 64 || bucket%4 != 0 || len(initial) != 1 {
			return nil, false
		}
		if !tokenPatternSampleMatches(kind, pattern, initial+strings.Repeat("a", max(bucket, 6)-1)) {
			return nil, false
		}
		query = query.Where("LOWER(t.name) LIKE ? ESCAPE '!'", "%"+strings.ToLower(initial)+"%")
	default:
		return nil, false
	}

	return query, true
}

func escapeTokenPatternLike(value string) string {
	return strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(value)
}

func tokenPatternSampleMatches(kind service.TokenNamePatternKind, pattern, sample string) bool {
	actualKind, actualPattern := service.NormalizeTokenName(sample)
	return actualKind == kind && actualPattern == pattern
}
