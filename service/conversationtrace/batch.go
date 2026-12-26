package conversationtrace

import (
	"archive/zip"
	"errors"
	"io"

	"github.com/QuantumNous/new-api/common"
)

const MaxBatchSize = 50

var (
	ErrBatchSize = errors.New("select between 1 and 50 conversations")
	ErrInvalidID = errors.New("invalid conversation ID")
)

// ValidateBatch checks the entire selection and removes duplicate IDs without
// changing their order. Only canonical trace IDs may become file names.
func ValidateBatch(ids []string) ([]string, error) {
	if len(ids) == 0 || len(ids) > MaxBatchSize {
		return nil, ErrBatchSize
	}
	result := make([]string, 0, len(ids))
	seen := make(map[string]bool, len(ids))
	for _, id := range ids {
		if !validTraceID(id) {
			return nil, ErrInvalidID
		}
		if !seen[id] {
			result = append(result, id)
			seen[id] = true
		}
	}
	return result, nil
}

// WriteZIP writes only projected conversation data. It processes one trace at a
// time; the caller can stage the ZIP before responding to avoid partial downloads.
func WriteZIP(w io.Writer, ids []string, siteHosts []string) error {
	ids, err := ValidateBatch(ids)
	if err != nil {
		return err
	}
	return writeZIPIDs(w, ids, siteHosts)
}

func WriteZIPQuery(w io.Writer, q Query, siteHosts []string) error {
	ids, err := QueryIDs(q)
	if err != nil {
		return err
	}
	return writeZIPIDs(w, ids, siteHosts)
}

func writeZIPIDs(w io.Writer, ids []string, siteHosts []string) error {
	archive := zip.NewWriter(w)
	for _, id := range ids {
		trace, err := Export(id, siteHosts)
		if err != nil {
			return err
		}
		data, err := common.Marshal(trace)
		if err != nil {
			return err
		}
		entry, err := archive.Create("conversation-" + id + ".json")
		if err != nil {
			return err
		}
		if _, err := entry.Write(data); err != nil {
			return err
		}
	}
	return archive.Close()
}
