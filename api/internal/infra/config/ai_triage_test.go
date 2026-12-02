package config

import (
	"strings"
	"testing"
)

// TestAITriageConfigDefaultsOff: with nothing set, AI triage is disabled and the instance cap is
// the documented default.
func TestAITriageConfigDefaultsOff(t *testing.T) {
	withoutEnv(t, "AI_TRIAGE_PROVIDER", "AI_TRIAGE_MODEL", "AI_TRIAGE_DAILY_CAP")
	t.Setenv("APP_ENV", "development")
	t.Setenv("DB_ENABLED", "false")

	cfg, err := LoadFresh()
	if err != nil {
		t.Fatalf("LoadFresh() error = %v", err)
	}
	if cfg.AITriage.Provider != AITriageProviderDisabled {
		t.Fatalf("provider = %q, want %q", cfg.AITriage.Provider, AITriageProviderDisabled)
	}
	if cfg.AITriage.Available() {
		t.Fatal("AI triage must be unavailable by default")
	}
	if cfg.AITriage.DailyCap != DefaultAITriageDailyCap {
		t.Fatalf("daily cap = %d, want %d", cfg.AITriage.DailyCap, DefaultAITriageDailyCap)
	}
	if cfg.AITriage.ModelLabel() != AITriageProviderDisabled {
		t.Fatalf("model label = %q, want the provider name", cfg.AITriage.ModelLabel())
	}
}

// TestAITriageFakeRefusedInProduction: the rule-based fake is for tests and local demos only.
func TestAITriageFakeRefusedInProduction(t *testing.T) {
	cfg := AITriageConfig{Provider: AITriageProviderFake, DailyCap: DefaultAITriageDailyCap}
	if err := validateAITriageConfig(cfg, AIConfig{}, false); err != nil {
		t.Fatalf("fake outside production: %v", err)
	}
	err := validateAITriageConfig(cfg, AIConfig{}, true)
	if err == nil || !strings.Contains(err.Error(), "AI_TRIAGE_PROVIDER") {
		t.Fatalf("fake in production: err = %v, want an AI_TRIAGE_PROVIDER refusal", err)
	}
	if err := validateAITriageConfig(AITriageConfig{Provider: AITriageProviderDisabled, DailyCap: 1}, AIConfig{}, true); err != nil {
		t.Fatalf("disabled in production: %v", err)
	}
}

func TestAITriageConfigRejectsUnknownProviderAndCap(t *testing.T) {
	for name, cfg := range map[string]AITriageConfig{
		"unknown provider": {Provider: "anthropic", DailyCap: 1},
		"cap zero":         {Provider: AITriageProviderDisabled, DailyCap: 0},
		"cap too large":    {Provider: AITriageProviderFake, DailyCap: 100001},
		"model too long":   {Provider: AITriageProviderFake, DailyCap: 1, Model: strings.Repeat("m", 65)},
	} {
		if err := validateAITriageConfig(cfg, AIConfig{}, false); err == nil {
			t.Errorf("%s: want an error", name)
		}
	}
	fake := AITriageConfig{Provider: AITriageProviderFake, DailyCap: 10, Model: "fake-rules"}
	if !fake.Available() || fake.ModelLabel() != "fake-rules" {
		t.Fatalf("fake config: available=%v label=%q", fake.Available(), fake.ModelLabel())
	}
	validAI := AIConfig{
		OpenAI: AIProviderConfig{APIKey: "sk-test", BaseURL: "https://api.openai.com/v1"},
		Gemini: AIProviderConfig{APIKey: "gem-test", BaseURL: DefaultGeminiBaseURL},
	}
	for _, liveProvider := range []string{AITriageProviderOpenAI, AITriageProviderOpenAICompat, AITriageProviderGemini} {
		live := AITriageConfig{Provider: liveProvider, DailyCap: 250, Model: "gemini-2.5-flash"}
		if err := validateAITriageConfig(live, validAI, true); err != nil {
			t.Fatalf("live provider %s in production: %v", liveProvider, err)
		}
		if !live.Available() || !live.IsAIProvider() {
			t.Fatalf("live provider %s: available=%v isAI=%v", liveProvider, live.Available(), live.IsAIProvider())
		}
	}
}

func TestValidate_AITriageProviderEnforcesProviderSecurity(t *testing.T) {
	tests := []struct {
		name      string
		env       string
		mutate    func(*Config)
		wantError string
	}{
		{
			name: "production openai_compat with AI_ENABLED=false rejects http base URL",
			env:  "production",
			mutate: func(cfg *Config) {
				cfg.AI.Enabled = false
				cfg.AI.OpenAI = AIProviderConfig{APIKey: "sk-test", BaseURL: "http://ai-proxy.internal/v1"}
				cfg.AITriage = AITriageConfig{Provider: AITriageProviderOpenAICompat, DailyCap: DefaultAITriageDailyCap}
			},
			wantError: "OPENAI_BASE_URL must use https in production",
		},
		{
			name: "production openai with AI_ENABLED=false rejects http base URL",
			env:  "production",
			mutate: func(cfg *Config) {
				cfg.AI.Enabled = false
				cfg.AI.OpenAI = AIProviderConfig{APIKey: "sk-test", BaseURL: "http://ai-proxy.internal/v1"}
				cfg.AITriage = AITriageConfig{Provider: AITriageProviderOpenAI, DailyCap: DefaultAITriageDailyCap}
			},
			wantError: "OPENAI_BASE_URL must use https in production",
		},
		{
			name: "production gemini with AI_ENABLED=false rejects http base URL",
			env:  "production",
			mutate: func(cfg *Config) {
				cfg.AI.Enabled = false
				cfg.AI.Gemini = AIProviderConfig{APIKey: "gem-test", BaseURL: "http://gemini-proxy.internal/v1"}
				cfg.AITriage = AITriageConfig{Provider: AITriageProviderGemini, DailyCap: DefaultAITriageDailyCap}
			},
			wantError: "GEMINI_BASE_URL must use https in production",
		},
		{
			name: "production mismatched AI_DEFAULT_PROVIDER and AI_TRIAGE_PROVIDER rejects http triage URL",
			env:  "production",
			mutate: func(cfg *Config) {
				cfg.AI = AIConfig{
					Enabled:             true,
					DefaultProvider:     AITriageProviderOpenAI,
					DefaultModel:        "gpt-4o-mini",
					RequestTimeout:      DefaultAIRequestTimeout,
					MaxInputBytes:       DefaultAIMaxInputBytes,
					MaxResponseBytes:    DefaultAIMaxResponseBytes,
					MaxStreamEventBytes: DefaultAIMaxStreamEventBytes,
					OpenAI:              AIProviderConfig{APIKey: "sk-test", BaseURL: "https://api.openai.com/v1"},
					Gemini:              AIProviderConfig{APIKey: "gem-test", BaseURL: "http://gemini-proxy.internal/v1"},
				}
				cfg.AITriage = AITriageConfig{Provider: AITriageProviderGemini, DailyCap: DefaultAITriageDailyCap}
			},
			wantError: "GEMINI_BASE_URL must use https in production",
		},
		{
			name: "production openai_compat with AI_ENABLED=false rejects missing API key",
			env:  "production",
			mutate: func(cfg *Config) {
				cfg.AI.Enabled = false
				cfg.AI.OpenAI = AIProviderConfig{BaseURL: "https://ai-proxy.internal/v1"}
				cfg.AITriage = AITriageConfig{Provider: AITriageProviderOpenAICompat, DailyCap: DefaultAITriageDailyCap}
			},
			wantError: "OPENAI_API_KEY is required when AI_TRIAGE_PROVIDER is openai_compat",
		},
		{
			name: "development openai_compat with AI_ENABLED=false allows http base URL",
			env:  "development",
			mutate: func(cfg *Config) {
				cfg.AI.Enabled = false
				cfg.AI.OpenAI = AIProviderConfig{APIKey: "sk-test", BaseURL: "http://127.0.0.1:8080/v1"}
				cfg.AITriage = AITriageConfig{Provider: AITriageProviderOpenAICompat, DailyCap: DefaultAITriageDailyCap}
			},
		},
		{
			name: "production gemini with AI_ENABLED=false allows default https URL and openai key fallback",
			env:  "production",
			mutate: func(cfg *Config) {
				cfg.AI.Enabled = false
				cfg.AI.OpenAI = AIProviderConfig{APIKey: "sk-test"}
				cfg.AITriage = AITriageConfig{Provider: AITriageProviderGemini, DailyCap: DefaultAITriageDailyCap}
			},
		},
		{
			name: "production disabled triage ignores http openai base URL when AI_ENABLED=false",
			env:  "production",
			mutate: func(cfg *Config) {
				cfg.AI.Enabled = false
				cfg.AI.OpenAI = AIProviderConfig{BaseURL: "http://ai-proxy.internal/v1"}
				cfg.AITriage = AITriageConfig{Provider: AITriageProviderDisabled, DailyCap: DefaultAITriageDailyCap}
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			cfg := baseValidConfig(tt.env)
			tt.mutate(cfg)
			err := validate(cfg)
			if tt.wantError == "" {
				if err != nil {
					t.Fatalf("validate() error = %v, want nil", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tt.wantError) {
				t.Fatalf("validate() error = %v, want substring %q", err, tt.wantError)
			}
		})
	}
}
