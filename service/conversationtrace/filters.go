package conversationtrace

import (
	"maps"
	"slices"
	"strings"
	"time"
)

type UserOption struct {
	ID       int    `json:"id"`
	Username string `json:"username"`
}

type Options struct {
	Models    []string     `json:"models"`
	Groups    []string     `json:"groups"`
	Protocols []string     `json:"protocols"`
	Users     []UserOption `json:"users"`
}

func FilterOptions() (Options, error) {
	models := make(map[string]struct{})
	groups := make(map[string]struct{})
	protocols := make(map[string]struct{})
	type userName struct {
		name      string
		updatedAt time.Time
	}
	users := make(map[int]userName)

	traceStore.Lock()
	if err := loadIndexLocked(); err != nil {
		traceStore.Unlock()
		return Options{}, err
	}
	for _, item := range traceStore.summaries {
		models[strings.TrimSpace(item.Model)] = struct{}{}
		groups[strings.TrimSpace(item.Group)] = struct{}{}
		protocols[strings.TrimSpace(item.Protocol)] = struct{}{}
		if item.UserID <= 0 {
			continue
		}
		prev, found := users[item.UserID]
		name := strings.TrimSpace(item.Username)
		// Keep unnamed accounts selectable, but prefer the latest known name.
		if found && prev.name != "" {
			if name == "" || item.UpdatedAt.Before(prev.updatedAt) {
				continue
			}
			if item.UpdatedAt.Equal(prev.updatedAt) && name >= prev.name {
				continue
			}
		}
		users[item.UserID] = userName{name: name, updatedAt: item.UpdatedAt}
	}
	traceStore.Unlock()

	options := Options{
		Models:    sortedFilterValues(models),
		Groups:    sortedFilterValues(groups),
		Protocols: sortedFilterValues(protocols),
		Users:     make([]UserOption, 0, len(users)),
	}
	for _, id := range slices.Sorted(maps.Keys(users)) {
		options.Users = append(options.Users, UserOption{ID: id, Username: users[id].name})
	}
	return options, nil
}

func sortedFilterValues(values map[string]struct{}) []string {
	delete(values, "")
	result := slices.AppendSeq(make([]string, 0, len(values)), maps.Keys(values))
	slices.Sort(result)
	return result
}
