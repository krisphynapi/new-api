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
	Promotion   int64 `json:"promotion"`
	Other       int64 `json:"other"`
	Settled     int   `json:"settled"`
}

type ledgerResponse struct {
	Month       string               `json:"month"`
	Opening     int64                `json:"opening"`
	PeriodID    int                  `json:"period_id"`
	CurrentID   int                  `json:"current_period_id"`
	PeriodStart int64                `json:"period_start"`
	PeriodEnd   int64                `json:"period_end"`
	Closed      bool                 `json:"closed"`
	CloseNote   string               `json:"close_note"`
	Periods     []model.LedgerPeriod `json:"periods"`
	CanWrite    bool                 `json:"can_write"`
	Totals      ledgerTotals         `json:"totals"`
	Year        ledgerTotals         `json:"year"`
	Costs       *model.LedgerEntry   `json:"costs"`
	Items       []model.LedgerEntry  `json:"items"`
	More        bool                 `json:"more"`
}

func AdminLedger(c *gin.Context) {
	now := time.Now().In(model.LedgerZone)
	month, err := time.ParseInLocation("2006-01", c.DefaultQuery("month", now.Format("2006-01")), model.LedgerZone)
	page, parseErr := strconv.Atoi(c.DefaultQuery("p", "1"))
	periodID, periodErr := strconv.Atoi(c.DefaultQuery("period_id", "0"))
	filter := c.DefaultQuery("filter", "all")
	archive := filter == "archive"
	if err != nil || parseErr != nil || periodErr != nil || periodID < 0 || page < 1 || page > 100000 || month.After(now) || month.Year() < 1970 || !slices.Contains([]string{"all", "income", "expense", "void", "archive"}, filter) {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var opening model.LedgerOpening
	db := model.DB.WithContext(c.Request.Context())
	if err := db.First(&opening, 1).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	resp := ledgerResponse{Opening: opening.OpenedAt, Month: month.Format("2006-01"), CanWrite: canWriteReceipts(c) && !archive, Items: []model.LedgerEntry{}, Periods: []model.LedgerPeriod{}}
	var periods []model.LedgerPeriod
	if err := db.Order("id DESC").Limit(100).Find(&periods).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	resp.Periods = periods
	var current model.LedgerPeriod
	for _, p := range periods {
		if p.OpenKey != nil && *p.OpenKey == "open" {
			current = p
			break
		}
	}
	if current.ID == 0 {
		common.ApiErrorT(c, "Failed to load ledger")
		return
	}
	resp.CurrentID = current.ID
	selected := current
	if periodID > 0 {
		found := false
		for _, p := range periods {
			if p.ID == periodID {
				selected = p
				found = true
				break
			}
		}
		if !found {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
	}
	if !archive {
		resp.PeriodID = selected.ID
		resp.PeriodStart = selected.StartedAt
		resp.PeriodEnd = selected.ClosedAt
		resp.Closed = selected.ClosedAt > 0
		resp.CloseNote = selected.CloseNote
		resp.CanWrite = resp.CanWrite && !resp.Closed
		month = time.Unix(selected.StartedAt, 0).In(model.LedgerZone)
		resp.Month = month.Format("2006-01")
	}
	start, end := month.Unix(), month.AddDate(0, 1, 0).Unix()
	jan := time.Date(month.Year(), 1, 1, 0, 0, 0, 0, model.LedgerZone)
	from, to := max(jan.Unix(), opening.OpenedAt), jan.AddDate(1, 0, 0).Unix()
	openingMonth := time.Unix(opening.OpenedAt, 0).In(model.LedgerZone).Format("2006-01")
	if !archive && periodID == 0 && resp.Month < openingMonth {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if archive {
		from = jan.Unix()
		to = min(to, opening.OpenedAt)
	}
	if !archive {
		from = selected.StartedAt
		to = selected.ClosedAt
		if to == 0 {
			to = now.Unix() + 1
		}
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
	if archive || !resp.Closed {
		err = model.PaidLedgerOrders(db).Select("id, trade_no, money, complete_time").Where("complete_time >= ? AND complete_time < ?", from, to).Order("complete_time DESC, id DESC").Scan(&orders).Error
		if err != nil {
			common.ApiError(c, err)
			return
		}
		for _, o := range orders {
			amount := decimal.NewFromFloat(o.Money).Shift(2).Round(0)
			if amount.IsNegative() || amount.GreaterThan(decimal.NewFromInt(9007199254740991-resp.Totals.Epay)) {
				common.ApiErrorT(c, "Invalid parameters")
				return
			}
			fen := amount.IntPart()
			resp.Totals.Epay += fen
			if (archive || filter == "all" || filter == "income") && len(resp.Items) <= offset+size {
				resp.Items = append(resp.Items, model.LedgerEntry{ID: o.Id, Kind: "epay", Note: o.TradeNo, AmountFen: fen, OccurredAt: o.CompleteTime})
			}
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
	} else if err := model.LedgerPeriodEntries(db, selected, to).Find(&entries).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	for i := range entries {
		e := &entries[i]
		inPeriod := e.OccurredAt >= start && e.OccurredAt < end
		if !archive {
			inPeriod = e.OccurredAt < to && model.LedgerPeriodIncludesEntry(selected, *e)
		}
		if inPeriod && e.Kind == "cost" {
			resp.Costs = e
		}
		income := e.Kind == "wechat" || e.Kind == "alipay" || e.Kind == "other"
		if !e.Voided {
			for _, t := range []*ledgerTotals{&resp.Year, &resp.Totals} {
				if t == &resp.Totals && !inPeriod {
					continue
				}
				switch {
				case e.Kind == "epay":
					t.Epay += e.AmountFen
				case income:
					t.Private += e.AmountFen
				case e.Kind == "upstream" || e.Kind == "cost":
					t.Upstream += e.AmountFen
					t.Server += e.ServerFen
					t.Settled++
				case e.Kind == "server":
					t.Server += e.AmountFen
				case e.Kind == "promotion":
					t.Promotion += e.AmountFen
				case e.Kind == "other_expense":
					t.Other += e.AmountFen
				default:
					t.Adjustments += e.AmountFen
				}
			}
		}
		matches := filter == "all" || filter == "income" && (income || e.Kind == "epay") || filter == "expense" && !income && e.Kind != "epay"
		if e.Voided {
			matches = filter == "void"
		}
		if inPeriod && (archive || matches) {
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
		if db.First(&prev, in.ID).Error != nil || prev.Kind == "epay" || prev.Voided && prev.Kind != "cost" || prev.Voided && in.Void {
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
		if !slices.Contains([]string{"wechat", "alipay", "other", "refund", "fee", "upstream", "server", "promotion", "other_expense", "cost"}, in.Kind) ||
			in.Amount == nil || *in.Amount < 0 || *in.Amount > 9999999999 ||
			in.At < earliest || in.At > now || utf8.RuneCountInString(entry.Note) > 300 || strings.ContainsRune(entry.Note, 0) {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
		entry.AmountFen = *in.Amount
		if in.Kind == "cost" {
			legacyCostTime := stamp.Day() == 1 && stamp.Hour() == 0 && stamp.Minute() == 0 && stamp.Second() == 0
			var period model.LedgerPeriod
			if db.Where("open_key = ?", "open").Take(&period).Error == nil && in.At == period.StartedAt {
				legacyCostTime = true
			}
			if in.Server == nil || *in.Server < 0 || *in.Server > 9999999999 || !legacyCostTime {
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
	if err := model.SaveLedgerEntry(db, &entry, in.ID); err != nil {
		var saved model.LedgerEntry
		if db.Where("submission = ?", entry.Submission).Take(&saved).Error != nil || saved.Actor != entry.Actor || saved.EntryKey != entry.EntryKey || saved.Revision != entry.Revision || saved.Kind != entry.Kind || saved.AmountFen != entry.AmountFen || saved.ServerFen != entry.ServerFen || saved.Note != entry.Note || saved.Voided != entry.Voided || saved.OccurredAt != entry.OccurredAt || !bytes.Equal(saved.Image, entry.Image) {
			common.ApiErrorT(c, "Failed to save")
			return
		}
		entry.ID = saved.ID
	}
	common.ApiSuccess(c, entry.ID)
}

func AdminCloseLedger(c *gin.Context) {
	var in struct {
		Submission string `json:"submission"`
		Note       string `json:"note"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20)
	if common.DecodeJson(c.Request.Body, &in) != nil {
		common.ApiErrorT(c, "Invalid request")
		return
	}
	key, err := uuid.Parse(in.Submission)
	if err != nil || key.Version() != 4 || utf8.RuneCountInString(strings.TrimSpace(in.Note)) > 300 || c.GetInt("id") <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := model.CloseLedgerPeriod(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), strings.TrimSpace(in.Note), key.String(), common.GetTimestamp()); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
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
