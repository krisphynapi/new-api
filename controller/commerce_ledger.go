package controller

import (
	"bytes"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/shopspring/decimal"
)

type ledgerTotals struct {
	Epay        int64 `json:"epay"`
	Private     int64 `json:"private"`
	Adjustments int64 `json:"adjustments"`
	Upstream    int64 `json:"upstream"`
	Server      int64 `json:"server"`
	Settled     int   `json:"settled"`
}

type ledgerResponse struct {
	Month    string              `json:"month"`
	Opening  int64               `json:"opening"`
	CanWrite bool                `json:"can_write"`
	Totals   ledgerTotals        `json:"totals"`
	Year     ledgerTotals        `json:"year"`
	Costs    *model.LedgerEntry  `json:"costs"`
	Items    []model.LedgerEntry `json:"items"`
	More     bool                `json:"more"`
}

func AdminLedger(c *gin.Context) {
	now := time.Now().In(model.LedgerZone)
	month, err := time.ParseInLocation("2006-01", c.DefaultQuery("month", now.Format("2006-01")), model.LedgerZone)
	page, parseErr := strconv.Atoi(c.DefaultQuery("p", "1"))
	filter := c.DefaultQuery("filter", "all")
	archive := filter == "archive"
	if err != nil || parseErr != nil || page < 1 || page > 100000 || month.After(now) || month.Year() < 1970 || !slices.Contains([]string{"all", "income", "expense", "void", "archive"}, filter) {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var opening model.LedgerOpening
	db := model.DB.WithContext(c.Request.Context())
	if err := db.First(&opening, 1).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	resp := ledgerResponse{Opening: opening.OpenedAt, Month: month.Format("2006-01"), CanWrite: canWriteReceipts(c) && !archive, Items: []model.LedgerEntry{}}
	start, end := month.Unix(), month.AddDate(0, 1, 0).Unix()
	jan := time.Date(month.Year(), 1, 1, 0, 0, 0, 0, model.LedgerZone)
	from, to := max(jan.Unix(), opening.OpenedAt), jan.AddDate(1, 0, 0).Unix()
	openingMonth := time.Unix(opening.OpenedAt, 0).In(model.LedgerZone).Format("2006-01")
	if !archive && resp.Month < openingMonth {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if archive {
		from = jan.Unix()
		to = min(to, opening.OpenedAt)
	}
	const size = 20
	offset := (page - 1) * size
	// Read compact projections without loading private images. Keep only the newest requested page prefix for the merge.
	var orders []struct {
		Id           int
		TradeNo      string
		Money        float64
		CompleteTime int64
	}
	err = model.PaidLedgerOrders(db).Select("id, trade_no, money, complete_time").Where("complete_time >= ? AND complete_time < ?", from, to).Order("complete_time DESC, id DESC").Scan(&orders).Error
	if err != nil {
		common.ApiError(c, err)
		return
	}
	for _, o := range orders {
		amount := decimal.NewFromFloat(o.Money).Shift(2).Round(0)
		if amount.IsNegative() || amount.GreaterThan(decimal.NewFromInt(9007199254740991-resp.Year.Epay)) {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
		fen := amount.IntPart()
		resp.Year.Epay += fen
		if o.CompleteTime < start || o.CompleteTime >= end {
			continue
		}
		resp.Totals.Epay += fen
		if (archive || filter == "all" || filter == "income") && len(resp.Items) <= offset+size {
			resp.Items = append(resp.Items, model.LedgerEntry{ID: o.Id, Kind: "epay", Note: o.TradeNo, AmountFen: fen, OccurredAt: o.CompleteTime})
		}
	}
	var entries []model.LedgerEntry
	if archive {
		var old []model.CommerceReceipt
		if err := db.Omit("Image").Where("received_at >= ? AND received_at < ?", jan.Unix(), jan.AddDate(1, 0, 0).Unix()).Find(&old).Error; err != nil {
			common.ApiError(c, err)
			return
		}
		for _, v := range old {
			entries = append(entries, model.LedgerEntry{ID: v.ID, Kind: v.Method, AmountFen: v.AmountFen, OccurredAt: v.ReceivedAt, Actor: v.CreatedBy, Note: v.Note, HasImage: v.HasImage, Voided: v.VoidedAt != 0})
		}
	} else if err := model.CurrentLedgerEntries(db).Where("occurred_at >= ? AND occurred_at < ?", jan.Unix(), to).Find(&entries).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	for i := range entries {
		e := &entries[i]
		selected := e.OccurredAt >= start && e.OccurredAt < end
		if selected && e.Kind == "cost" {
			resp.Costs = e
		}
		income := e.Kind == "wechat" || e.Kind == "alipay" || e.Kind == "other"
		if !e.Voided {
			for _, t := range []*ledgerTotals{&resp.Year, &resp.Totals} {
				if t == &resp.Totals && !selected {
					continue
				}
				switch {
				case income:
					t.Private += e.AmountFen
				case e.Kind == "cost":
					t.Upstream += e.AmountFen
					t.Server += e.ServerFen
					t.Settled++
				default:
					t.Adjustments += e.AmountFen
				}
			}
		}
		matches := filter == "all" || filter == "income" && income || filter == "expense" && !income
		if e.Voided {
			matches = filter == "void"
		}
		if selected && (archive || matches) {
			resp.Items = append(resp.Items, *e)
		}
	}
	slices.SortFunc(resp.Items, func(a, b model.LedgerEntry) int {
		if a.OccurredAt != b.OccurredAt {
			return int(b.OccurredAt - a.OccurredAt)
		}
		if a.Kind != b.Kind {
			return strings.Compare(a.Kind, b.Kind)
		}
		return b.ID - a.ID
	})
	resp.More = len(resp.Items) > offset+size
	resp.Items = resp.Items[min(offset, len(resp.Items)):min(offset+size, len(resp.Items))]
	common.ApiSuccess(c, resp)
}

func AdminSaveLedger(c *gin.Context) {
	var in struct {
		Submission  string `json:"submission"`
		ID          int    `json:"id"`
		Kind        string `json:"kind"`
		Amount      *int64 `json:"amount_fen"`
		Server      *int64 `json:"server_fen"`
		At          int64  `json:"occurred_at"`
		Note        string `json:"note"`
		Image       []byte `json:"image"`
		RemoveImage bool   `json:"remove_image"`
		Void        bool   `json:"void"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 7<<20)
	if common.DecodeJson(c.Request.Body, &in) != nil {
		common.ApiErrorT(c, "Invalid request")
		return
	}
	key, err := uuid.Parse(in.Submission)
	db := model.DB.WithContext(c.Request.Context())
	now := common.GetTimestamp()
	entry := model.LedgerEntry{Actor: c.GetInt("id"), Submission: key.String(), EntryKey: key.String(), Revision: 1, CreatedAt: now, Kind: in.Kind, OccurredAt: in.At, Note: strings.TrimSpace(in.Note)}
	if err != nil || key.Version() != 4 || in.ID < 0 || entry.Actor <= 0 || in.Void && in.ID == 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if in.ID != 0 {
		var prev model.LedgerEntry
		if db.First(&prev, in.ID).Error != nil || prev.Voided && prev.Kind != "cost" || prev.Voided && in.Void {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
		if in.Void {
			entry = prev
			entry.ID = 0
			entry.Voided = true
			entry.Submission = key.String()
			entry.Actor = c.GetInt("id")
			entry.CreatedAt = now
		} else {
			if (prev.Kind == "cost") != (in.Kind == "cost") || prev.Kind == "cost" && prev.OccurredAt != in.At {
				common.ApiErrorT(c, "Invalid parameters")
				return
			}
			if !in.RemoveImage && !prev.Voided {
				entry.Image = prev.Image
			}
		}
		entry.EntryKey = prev.EntryKey
		entry.Revision = prev.Revision + 1
	}
	if !in.Void {
		var opening model.LedgerOpening
		if err := db.First(&opening, 1).Error; err != nil {
			common.ApiError(c, err)
			return
		}
		stamp := time.Unix(in.At, 0).In(model.LedgerZone)
		month := stamp.Format("2006-01")
		earliest := opening.OpenedAt
		if in.Kind == "cost" {
			// Costs use the first instant of the accounting month, even for a partial month.
			opened := time.Unix(earliest, 0).In(model.LedgerZone)
			earliest = time.Date(opened.Year(), opened.Month(), 1, 0, 0, 0, 0, model.LedgerZone).Unix()
		}
		if !slices.Contains([]string{"wechat", "alipay", "refund", "fee", "cost"}, in.Kind) ||
			in.Amount == nil || *in.Amount < 0 || *in.Amount > 9999999999 ||
			in.At < earliest || in.At > now || utf8.RuneCountInString(entry.Note) > 300 || strings.ContainsRune(entry.Note, 0) {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
		entry.AmountFen = *in.Amount
		if in.Kind == "cost" {
			if in.Server == nil || *in.Server < 0 || *in.Server > 9999999999 || stamp.Day() != 1 || stamp.Hour() != 0 || stamp.Minute() != 0 || stamp.Second() != 0 {
				common.ApiErrorT(c, "Invalid parameters")
				return
			}
			entry.EntryKey = "cost-" + month
			entry.ServerFen = *in.Server
		} else if *in.Amount == 0 || in.Server != nil {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
		if len(in.Image) > 0 {
			cfg, format, err := image.DecodeConfig(bytes.NewReader(in.Image))
			if err != nil || len(in.Image) > 5<<20 || (format != "jpeg" && format != "png") || cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > 16000000/cfg.Height {
				common.ApiErrorT(c, "Invalid receipt image")
				return
			}
			if _, _, err := image.Decode(bytes.NewReader(in.Image)); err != nil {
				common.ApiErrorT(c, "Invalid receipt image")
				return
			}
			entry.Image = in.Image
		}
		entry.HasImage = len(entry.Image) > 0
	}
	// Unique (entry_key, revision) rejects stale writers, including concurrent monthly settlements.
	if err := db.Create(&entry).Error; err != nil {
		var saved model.LedgerEntry
		if db.Where("submission = ?", entry.Submission).Take(&saved).Error != nil || saved.Actor != entry.Actor || saved.EntryKey != entry.EntryKey || saved.Revision != entry.Revision || saved.Kind != entry.Kind || saved.AmountFen != entry.AmountFen || saved.ServerFen != entry.ServerFen || saved.Note != entry.Note || saved.Voided != entry.Voided || saved.OccurredAt != entry.OccurredAt || !bytes.Equal(saved.Image, entry.Image) {
			common.ApiErrorT(c, "Failed to save")
			return
		}
		entry.ID = saved.ID
	}
	common.ApiSuccess(c, entry.ID)
}

func AdminLedgerImage(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	var entry model.LedgerEntry
	if id <= 0 || model.DB.Select("image").Where("id = ? AND has_image = ?", id, true).Take(&entry).Error != nil {
		c.Status(http.StatusNotFound)
		return
	}
	c.Header("Cache-Control", "private, no-store")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Data(http.StatusOK, http.DetectContentType(entry.Image), entry.Image)
}

func AdminLedgerHistory(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	var entries []model.LedgerEntry
	if id <= 0 {
		common.ApiErrorT(c, "Invalid ID")
		return
	}
	if err := model.DB.Omit("Image").Where("entry_key = (?)", model.DB.Model(&model.LedgerEntry{}).Select("entry_key").Where("id = ?", id)).Order("revision DESC").Find(&entries).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, entries)
}
