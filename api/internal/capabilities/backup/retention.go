package backup

import (
	"errors"
	"fmt"
	"sort"
	"time"
)

const (
	// TierDaily marks backups retained solely by the daily retention tier.
	TierDaily = "daily"
	// TierWeekly marks backups retained solely by the weekly retention tier.
	TierWeekly = "weekly"
	// TierDailyWeekly marks backups retained by both daily and weekly tiers.
	TierDailyWeekly = "daily+weekly"
)

// ErrInvalidRetentionPolicy indicates Daily < 1 or Weekly < 0.
var ErrInvalidRetentionPolicy = errors.New("backup: invalid retention policy")

// RetentionPolicy configures how many distinct UTC days and UTC ISO weeks are retained.
type RetentionPolicy struct {
	Daily  int `json:"daily"`
	Weekly int `json:"weekly"`
}

// Validate checks that the retention policy bounds are valid.
func (p RetentionPolicy) Validate() error {
	if p.Daily < 1 {
		return fmt.Errorf("%w: daily must be at least 1", ErrInvalidRetentionPolicy)
	}
	if p.Weekly < 0 {
		return fmt.Errorf("%w: weekly must be non-negative", ErrInvalidRetentionPolicy)
	}
	return nil
}

// BackupEntry represents a backup candidate for retention planning.
type BackupEntry struct {
	ID        string    `json:"id"`
	CreatedAt time.Time `json:"created_at"`
}

// RetentionPlan splits backup entries into Keep and Prune sets with tier annotations.
type RetentionPlan struct {
	Keep  []BackupEntry     `json:"keep"`
	Prune []BackupEntry     `json:"prune"`
	Tiers map[string]string `json:"tiers"`
}

// PlanRetention classifies backups into daily and weekly retention tiers.
// Backups are evaluated newest-first (CreatedAt desc, tie-breaking by ID desc).
// Daily keeps the newest backup per distinct UTC calendar date up to policy.Daily days.
// Weekly keeps the newest backup per distinct UTC ISO week up to policy.Weekly weeks.
func PlanRetention(entries []BackupEntry, policy RetentionPolicy) (RetentionPlan, error) {
	if err := policy.Validate(); err != nil {
		return RetentionPlan{}, err
	}

	sorted := make([]BackupEntry, len(entries))
	copy(sorted, entries)
	sort.Slice(sorted, func(i, j int) bool {
		if !sorted[i].CreatedAt.Equal(sorted[j].CreatedAt) {
			return sorted[i].CreatedAt.After(sorted[j].CreatedAt)
		}
		return sorted[i].ID > sorted[j].ID
	})

	keepDaily := make([]bool, len(sorted))
	seenDays := make(map[string]struct{}, policy.Daily)
	for i, entry := range sorted {
		if len(seenDays) >= policy.Daily {
			break
		}
		dayKey := entry.CreatedAt.UTC().Format("2006-01-02")
		if _, exists := seenDays[dayKey]; exists {
			continue
		}
		seenDays[dayKey] = struct{}{}
		keepDaily[i] = true
	}

	keepWeekly := make([]bool, len(sorted))
	if policy.Weekly > 0 {
		seenWeeks := make(map[string]struct{}, policy.Weekly)
		for i, entry := range sorted {
			if len(seenWeeks) >= policy.Weekly {
				break
			}
			year, week := entry.CreatedAt.UTC().ISOWeek()
			weekKey := fmt.Sprintf("%04d-W%02d", year, week)
			if _, exists := seenWeeks[weekKey]; exists {
				continue
			}
			seenWeeks[weekKey] = struct{}{}
			keepWeekly[i] = true
		}
	}

	plan := RetentionPlan{
		Keep:  make([]BackupEntry, 0, len(sorted)),
		Prune: make([]BackupEntry, 0),
		Tiers: make(map[string]string),
	}

	for i, entry := range sorted {
		daily := keepDaily[i]
		weekly := keepWeekly[i]
		switch {
		case daily && weekly:
			plan.Keep = append(plan.Keep, entry)
			plan.Tiers[entry.ID] = TierDailyWeekly
		case daily:
			plan.Keep = append(plan.Keep, entry)
			plan.Tiers[entry.ID] = TierDaily
		case weekly:
			plan.Keep = append(plan.Keep, entry)
			plan.Tiers[entry.ID] = TierWeekly
		default:
			plan.Prune = append(plan.Prune, entry)
		}
	}

	return plan, nil
}
