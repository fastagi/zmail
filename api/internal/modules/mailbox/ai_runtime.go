package mailbox

import (
	"strings"

	"github.com/fastagi/zmail/api/internal/capabilities/ai"
	"github.com/fastagi/zmail/api/internal/modules/mailbox/triage"
)

// newMailboxAIGenerator builds a live capabilities/ai TextGenerator from Settings when either
// AI_ENABLED is true or AI_TRIAGE_PROVIDER names a live AI provider with credentials configured.
// Returns (nil, "", "") when no live AI provider is configured so callers fall back deterministically.
func newMailboxAIGenerator(settings Settings) (triage.TextGenerator, string, string) {
	provider := ""
	model := ""
	switch {
	case settings.AI.Enabled:
		provider = strings.ToLower(strings.TrimSpace(settings.AI.DefaultProvider))
		model = strings.TrimSpace(settings.AI.DefaultModel)
	case settings.Triage.IsAIProvider():
		provider = strings.ToLower(strings.TrimSpace(settings.Triage.Provider))
		model = strings.TrimSpace(settings.Triage.Model)
		if model == "" {
			model = strings.TrimSpace(settings.AI.DefaultModel)
		}
	default:
		return nil, "", ""
	}
	if model == "" {
		if provider == ai.ProviderGemini {
			model = "gemini-2.5-flash"
		} else {
			model = "gpt-4o-mini"
		}
	}
	manager := ai.NewManager(ai.Config{
		Enabled:         true,
		DefaultProvider: provider,
		DefaultModel:    model,
		RequestTimeout:  settings.AI.RequestTimeout,
		Limits: ai.RequestLimits{
			MaxInputBytes:       settings.AI.MaxInputBytes,
			MaxResponseBytes:    settings.AI.MaxResponseBytes,
			MaxStreamEventBytes: settings.AI.MaxStreamEventBytes,
		},
		OpenAI: ai.ProviderConfig{
			APIKey:  settings.AI.OpenAI.APIKey,
			BaseURL: settings.AI.OpenAI.BaseURL,
		},
		Gemini: ai.ProviderConfig{
			APIKey:  settings.AI.Gemini.APIKey,
			BaseURL: settings.AI.Gemini.BaseURL,
		},
	})
	if len(manager.ProviderNames()) == 0 {
		return nil, "", ""
	}
	return manager, provider, model
}
