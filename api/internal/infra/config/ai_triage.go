package config

import (
	"fmt"
	"net/url"
	"strings"
)

// AI triage model providers.
const (
	// AITriageProviderDisabled is the default: no model is called and the feature stays hidden.
	AITriageProviderDisabled = "disabled"
	// AITriageProviderFake classifies with fixed rules for tests and local demos. Production
	// refuses to start with it.
	AITriageProviderFake = "fake"
	// AITriageProviderOpenAI classifies with the OpenAI Responses API provider.
	AITriageProviderOpenAI = "openai"
	// AITriageProviderOpenAICompat classifies with an OpenAI-compatible Chat Completions endpoint.
	AITriageProviderOpenAICompat = "openai_compat"
	// AITriageProviderGemini classifies with Google Gemini's OpenAI-compatible endpoint.
	AITriageProviderGemini = "gemini"

	// DefaultGeminiBaseURL is Google Gemini's OpenAI-compatible base URL.
	DefaultGeminiBaseURL = "https://generativelanguage.googleapis.com/v1beta/openai"

	// DefaultAITriageDailyCap is the instance ceiling of model calls per organization per UTC day.
	DefaultAITriageDailyCap = 500
	// MaxAITriageDailyCap is the highest AI_TRIAGE_DAILY_CAP accepted.
	MaxAITriageDailyCap = 100000
	// maxAITriageModelLength matches mail_triage.model.
	maxAITriageModelLength = 64
)

// AITriageConfig selects the model behind mailbox AI triage and bounds its use.
type AITriageConfig struct {
	// Provider is "disabled" (default), "fake", "openai", "openai_compat", or "gemini".
	Provider string
	// Model labels stored results and selects the provider model; empty uses AI_DEFAULT_MODEL or provider default.
	Model string
	// DailyCap bounds the model calls one organization may make per UTC day; an organization's
	// own cap can only be lower.
	DailyCap int
}

// Available reports whether a model is configured, so the feature may be offered at all.
func (c AITriageConfig) Available() bool {
	return c.Provider != "" && c.Provider != AITriageProviderDisabled
}

// IsAIProvider reports whether the triage provider uses a live capabilities/ai provider.
func (c AITriageConfig) IsAIProvider() bool {
	switch c.Provider {
	case AITriageProviderOpenAI, AITriageProviderOpenAICompat, AITriageProviderGemini:
		return true
	default:
		return false
	}
}

// ModelLabel is the model name stored with each result.
func (c AITriageConfig) ModelLabel() string {
	if c.Model != "" {
		return c.Model
	}
	if c.Provider == "" {
		return AITriageProviderDisabled
	}
	return c.Provider
}

// validateAITriageConfig refuses unknown providers, the fake provider in production, caps
// outside 1..MaxAITriageDailyCap, and live AI providers missing credentials or production HTTPS.
// A zero value (a config built in code) is the disabled default.
func validateAITriageConfig(c AITriageConfig, aiConfig AIConfig, production bool) error {
	if c == (AITriageConfig{}) {
		return nil
	}
	switch c.Provider {
	case "", AITriageProviderDisabled:
	case AITriageProviderFake:
		if production {
			return fmt.Errorf("AI_TRIAGE_PROVIDER=fake is for tests and local demos only and is refused in production")
		}
	case AITriageProviderOpenAI, AITriageProviderOpenAICompat, AITriageProviderGemini:
	default:
		return fmt.Errorf("AI_TRIAGE_PROVIDER must be %q, %q, %q, %q, or %q",
			AITriageProviderDisabled, AITriageProviderFake, AITriageProviderOpenAI, AITriageProviderOpenAICompat, AITriageProviderGemini)
	}
	if c.DailyCap < 1 || c.DailyCap > MaxAITriageDailyCap {
		return fmt.Errorf("AI_TRIAGE_DAILY_CAP must be between 1 and %d", MaxAITriageDailyCap)
	}
	if len(c.Model) > maxAITriageModelLength {
		return fmt.Errorf("AI_TRIAGE_MODEL must be at most %d characters", maxAITriageModelLength)
	}
	if c.IsAIProvider() {
		return validateSelectedAIProvider(c.Provider, aiConfig, production, "AI_TRIAGE_PROVIDER")
	}
	return nil
}

func validateSelectedAIProvider(provider string, aiConfig AIConfig, production bool, sourceEnv string) error {
	var keyEnv, urlEnv, apiKey, rawURL string
	switch provider {
	case AITriageProviderOpenAI, AITriageProviderOpenAICompat:
		keyEnv, urlEnv = "OPENAI_API_KEY", "OPENAI_BASE_URL"
		apiKey, rawURL = strings.TrimSpace(aiConfig.OpenAI.APIKey), strings.TrimSpace(aiConfig.OpenAI.BaseURL)
	case AITriageProviderGemini:
		keyEnv, urlEnv = "GEMINI_API_KEY", "GEMINI_BASE_URL"
		apiKey = strings.TrimSpace(aiConfig.Gemini.APIKey)
		rawURL = strings.TrimSpace(aiConfig.Gemini.BaseURL)
		if apiKey == "" && strings.TrimSpace(aiConfig.OpenAI.APIKey) != "" {
			apiKey = strings.TrimSpace(aiConfig.OpenAI.APIKey)
		}
		if rawURL == "" {
			rawURL = DefaultGeminiBaseURL
		}
	default:
		return fmt.Errorf("%s %q is not registered by this scaffold", sourceEnv, provider)
	}
	if apiKey == "" {
		if sourceEnv == "AI_DEFAULT_PROVIDER" {
			return fmt.Errorf("%s is required when AI_ENABLED is true and AI_DEFAULT_PROVIDER is %s", keyEnv, provider)
		}
		return fmt.Errorf("%s is required when %s is %s", keyEnv, sourceEnv, provider)
	}
	endpoint, err := url.Parse(rawURL)
	if err != nil || !endpoint.IsAbs() || endpoint.Host == "" || endpoint.User != nil || endpoint.RawQuery != "" || endpoint.Fragment != "" {
		return fmt.Errorf("%s must be an absolute http or https URL without credentials, query, or fragment", urlEnv)
	}
	if endpoint.Scheme != "https" && endpoint.Scheme != "http" {
		return fmt.Errorf("%s must use http or https", urlEnv)
	}
	if production && endpoint.Scheme != "https" {
		return fmt.Errorf("%s must use https in production", urlEnv)
	}
	return nil
}
