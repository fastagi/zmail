package backup

import (
	"errors"
	"testing"
	"time"
)

func utcTime(year int, month time.Month, day, hour int) time.Time {
	return time.Date(year, month, day, hour, 0, 0, 0, time.UTC)
}

func TestPlanRetention_FewerThanDaily(t *testing.T) {
	t.Parallel()

	entries := []BackupEntry{
		{ID: "b1", CreatedAt: utcTime(2026, time.May, 1, 10)},
		{ID: "b2", CreatedAt: utcTime(2026, time.May, 2, 10)},
	}

	plan, err := PlanRetention(entries, RetentionPolicy{Daily: 7, Weekly: 4})
	if err != nil {
		t.Fatalf("PlanRetention: %v", err)
	}
	if len(plan.Keep) != 2 {
		t.Fatalf("keep len = %d, want 2", len(plan.Keep))
	}
	if len(plan.Prune) != 0 {
		t.Fatalf("prune len = %d, want 0", len(plan.Prune))
	}
	if plan.Keep[0].ID != "b2" || plan.Keep[1].ID != "b1" {
		t.Fatalf("unexpected keep order: %+v", plan.Keep)
	}
	// Both are in the same ISO week (2026-W18), so only newest (b2) gets daily+weekly.
	if plan.Tiers["b2"] != TierDailyWeekly {
		t.Fatalf("tier[b2] = %q, want %q", plan.Tiers["b2"], TierDailyWeekly)
	}
	if plan.Tiers["b1"] != TierDaily {
		t.Fatalf("tier[b1] = %q, want %q", plan.Tiers["b1"], TierDaily)
	}
}

func TestPlanRetention_MultipleBackupsSameDay(t *testing.T) {
	t.Parallel()

	entries := []BackupEntry{
		{ID: "morning", CreatedAt: utcTime(2026, time.May, 10, 6)},
		{ID: "evening", CreatedAt: utcTime(2026, time.May, 10, 22)},
		{ID: "noon", CreatedAt: utcTime(2026, time.May, 10, 12)},
	}

	plan, err := PlanRetention(entries, RetentionPolicy{Daily: 3, Weekly: 0})
	if err != nil {
		t.Fatalf("PlanRetention: %v", err)
	}
	if len(plan.Keep) != 1 || plan.Keep[0].ID != "evening" {
		t.Fatalf("keep = %+v, want [evening]", plan.Keep)
	}
	if len(plan.Prune) != 2 {
		t.Fatalf("prune len = %d, want 2", len(plan.Prune))
	}
	if plan.Tiers["evening"] != TierDaily {
		t.Fatalf("tier[evening] = %q, want %q", plan.Tiers["evening"], TierDaily)
	}
}

func TestPlanRetention_DailyAndWeeklyOverlap(t *testing.T) {
	t.Parallel()

	// Span 3 weeks:
	// Week 1 (2026-W20): May 11 (Mon), May 12 (Tue), May 13 (Wed)
	// Week 2 (2026-W19): May 5 (Tue), May 6 (Wed)
	// Week 3 (2026-W18): Apr 28 (Tue)
	// Week 4 (2026-W17): Apr 21 (Tue) -> should be pruned when Daily=2, Weekly=3
	entries := []BackupEntry{
		{ID: "w20-wed", CreatedAt: utcTime(2026, time.May, 13, 12)},
		{ID: "w20-tue", CreatedAt: utcTime(2026, time.May, 12, 12)},
		{ID: "w20-mon", CreatedAt: utcTime(2026, time.May, 11, 12)},
		{ID: "w19-wed", CreatedAt: utcTime(2026, time.May, 6, 12)},
		{ID: "w19-tue", CreatedAt: utcTime(2026, time.May, 5, 12)},
		{ID: "w18-tue", CreatedAt: utcTime(2026, time.April, 28, 12)},
		{ID: "w17-tue", CreatedAt: utcTime(2026, time.April, 21, 12)},
	}

	plan, err := PlanRetention(entries, RetentionPolicy{Daily: 2, Weekly: 3})
	if err != nil {
		t.Fatalf("PlanRetention: %v", err)
	}

	wantTiers := map[string]string{
		"w20-wed": TierDailyWeekly,
		"w20-tue": TierDaily,
		"w19-wed": TierWeekly,
		"w18-tue": TierWeekly,
	}

	if len(plan.Keep) != len(wantTiers) {
		t.Fatalf("keep len = %d, want %d (%+v)", len(plan.Keep), len(wantTiers), plan.Keep)
	}
	for id, wantTier := range wantTiers {
		if got := plan.Tiers[id]; got != wantTier {
			t.Errorf("tier[%s] = %q, want %q", id, got, wantTier)
		}
	}

	wantPruned := map[string]bool{
		"w20-mon": true,
		"w19-tue": true,
		"w17-tue": true,
	}
	if len(plan.Prune) != len(wantPruned) {
		t.Fatalf("prune len = %d, want %d (%+v)", len(plan.Prune), len(wantPruned), plan.Prune)
	}
	for _, entry := range plan.Prune {
		if !wantPruned[entry.ID] {
			t.Errorf("unexpected pruned entry: %s", entry.ID)
		}
	}
}

func TestPlanRetention_WeeklyZero(t *testing.T) {
	t.Parallel()

	entries := []BackupEntry{
		{ID: "d3", CreatedAt: utcTime(2026, time.May, 3, 10)},
		{ID: "d2", CreatedAt: utcTime(2026, time.May, 2, 10)},
		{ID: "d1", CreatedAt: utcTime(2026, time.May, 1, 10)},
	}

	plan, err := PlanRetention(entries, RetentionPolicy{Daily: 2, Weekly: 0})
	if err != nil {
		t.Fatalf("PlanRetention: %v", err)
	}
	if len(plan.Keep) != 2 {
		t.Fatalf("keep len = %d, want 2", len(plan.Keep))
	}
	for _, kept := range plan.Keep {
		if plan.Tiers[kept.ID] != TierDaily {
			t.Errorf("tier[%s] = %q, want %q", kept.ID, plan.Tiers[kept.ID], TierDaily)
		}
	}
	if len(plan.Prune) != 1 || plan.Prune[0].ID != "d1" {
		t.Fatalf("prune = %+v, want [d1]", plan.Prune)
	}
}

func TestPlanRetention_ISOWeekYearBoundary(t *testing.T) {
	t.Parallel()

	// 2024-12-30 (Mon), 2024-12-31 (Tue), and 2025-01-01 (Wed) all belong to ISO week 2025-W01.
	// 2024-12-29 (Sun) belongs to ISO week 2024-W52.
	entries := []BackupEntry{
		{ID: "jan1", CreatedAt: utcTime(2025, time.January, 1, 8)},
		{ID: "dec31", CreatedAt: utcTime(2024, time.December, 31, 8)},
		{ID: "dec30", CreatedAt: utcTime(2024, time.December, 30, 8)},
		{ID: "dec29", CreatedAt: utcTime(2024, time.December, 29, 8)},
	}

	plan, err := PlanRetention(entries, RetentionPolicy{Daily: 1, Weekly: 2})
	if err != nil {
		t.Fatalf("PlanRetention: %v", err)
	}

	// Daily keeps jan1 (2025-01-01).
	// Weekly keeps jan1 (2025-W01) and dec29 (2024-W52); dec31 and dec30 share 2025-W01 so they are pruned.
	if plan.Tiers["jan1"] != TierDailyWeekly {
		t.Fatalf("tier[jan1] = %q, want %q", plan.Tiers["jan1"], TierDailyWeekly)
	}
	if plan.Tiers["dec29"] != TierWeekly {
		t.Fatalf("tier[dec29] = %q, want %q", plan.Tiers["dec29"], TierWeekly)
	}
	if len(plan.Prune) != 2 {
		t.Fatalf("prune = %+v, want [dec31, dec30]", plan.Prune)
	}
	if plan.Prune[0].ID != "dec31" || plan.Prune[1].ID != "dec30" {
		t.Fatalf("unexpected prune entries: %+v", plan.Prune)
	}
}

func TestPlanRetention_TieBreakByIDDesc(t *testing.T) {
	t.Parallel()

	ts := utcTime(2026, time.May, 15, 12)
	entries := []BackupEntry{
		{ID: "b-001", CreatedAt: ts},
		{ID: "b-003", CreatedAt: ts},
		{ID: "b-002", CreatedAt: ts},
	}

	plan, err := PlanRetention(entries, RetentionPolicy{Daily: 1, Weekly: 0})
	if err != nil {
		t.Fatalf("PlanRetention: %v", err)
	}
	if len(plan.Keep) != 1 || plan.Keep[0].ID != "b-003" {
		t.Fatalf("keep = %+v, want [b-003]", plan.Keep)
	}
}

func TestPlanRetention_InvalidPolicy(t *testing.T) {
	t.Parallel()

	invalid := []RetentionPolicy{
		{Daily: 0, Weekly: 4},
		{Daily: -1, Weekly: 0},
		{Daily: 7, Weekly: -1},
	}

	for _, policy := range invalid {
		if _, err := PlanRetention(nil, policy); !errors.Is(err, ErrInvalidRetentionPolicy) {
			t.Errorf("policy %+v: got err %v, want ErrInvalidRetentionPolicy", policy, err)
		}
	}
}
