package triage

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/fastagi/zmail/api/internal/capabilities/ai"
	"github.com/fastagi/zmail/api/internal/infra/config"
)

// TextGenerator is the minimal capabilities/ai contract used by the triage AI model.
type TextGenerator interface {
	GenerateText(ctx context.Context, req *ai.TextRequest) (*ai.TextResponse, error)
}

type aiModel struct {
	generator TextGenerator
	provider  string
	model     string
}

// NewAIModel builds a triage.Model backed by capabilities/ai.
func NewAIModel(generator TextGenerator, provider, model string) Model {
	if generator == nil {
		return DisabledModel{}
	}
	return &aiModel{
		generator: generator,
		provider:  strings.ToLower(strings.TrimSpace(provider)),
		model:     strings.TrimSpace(model),
	}
}

func buildAIManagerForTriage(triageCfg config.AITriageConfig, aiCfg config.AIConfig) (Model, bool) {
	if !triageCfg.IsAIProvider() {
		return DisabledModel{}, false
	}
	modelName := strings.TrimSpace(triageCfg.Model)
	if modelName == "" {
		modelName = strings.TrimSpace(aiCfg.DefaultModel)
	}
	if modelName == "" {
		if triageCfg.Provider == config.AITriageProviderGemini {
			modelName = "gemini-2.5-flash"
		} else {
			modelName = "gpt-4o-mini"
		}
	}
	manager := ai.NewManager(ai.Config{
		Enabled:         true,
		DefaultProvider: triageCfg.Provider,
		DefaultModel:    modelName,
		RequestTimeout:  aiCfg.RequestTimeout,
		Limits: ai.RequestLimits{
			MaxInputBytes:       aiCfg.MaxInputBytes,
			MaxResponseBytes:    aiCfg.MaxResponseBytes,
			MaxStreamEventBytes: aiCfg.MaxStreamEventBytes,
		},
		OpenAI: ai.ProviderConfig{
			APIKey:  aiCfg.OpenAI.APIKey,
			BaseURL: aiCfg.OpenAI.BaseURL,
		},
		Gemini: ai.ProviderConfig{
			APIKey:  aiCfg.Gemini.APIKey,
			BaseURL: aiCfg.Gemini.BaseURL,
		},
	})
	if len(manager.ProviderNames()) == 0 {
		return DisabledModel{}, false
	}
	return NewAIModel(manager, triageCfg.Provider, modelName), true
}

func (m *aiModel) Classify(ctx context.Context, input Input) (Output, error) {
	if m == nil || m.generator == nil {
		return Output{}, ErrUnavailable
	}
	sandboxed, err := sandboxedMailData(input)
	if err != nil {
		return Output{}, fmt.Errorf("%w: marshal classify input", ErrModelFailed)
	}
	resp, err := m.generator.GenerateText(ctx, &ai.TextRequest{
		Provider:     m.provider,
		Model:        m.model,
		Instructions: triageInstructions,
		Input:        sandboxed,
	})
	if err != nil {
		return Output{}, mapAIModelError(err)
	}
	cleaned := extractJSONObject(resp.Text)
	var out Output
	if err := json.Unmarshal([]byte(cleaned), &out); err != nil {
		return Output{}, fmt.Errorf("%w: decode classify JSON: %v", ErrModelFailed, err)
	}
	return out, nil
}

func (m *aiModel) Draft(ctx context.Context, input DraftInput) (DraftOutput, error) {
	if m == nil || m.generator == nil {
		return DraftOutput{}, ErrUnavailable
	}
	if len(input.Messages) == 0 {
		return DraftOutput{}, ErrModelFailed
	}
	sandboxed, err := sandboxedMailData(input)
	if err != nil {
		return DraftOutput{}, fmt.Errorf("%w: marshal draft input", ErrModelFailed)
	}
	resp, err := m.generator.GenerateText(ctx, &ai.TextRequest{
		Provider:     m.provider,
		Model:        m.model,
		Instructions: draftInstructions,
		Input:        sandboxed,
	})
	if err != nil {
		return DraftOutput{}, mapAIModelError(err)
	}
	cleaned := extractJSONObject(resp.Text)
	var out DraftOutput
	if err := json.Unmarshal([]byte(cleaned), &out); err != nil {
		return DraftOutput{}, fmt.Errorf("%w: decode draft JSON: %v", ErrModelFailed, err)
	}
	return out, nil
}

func sandboxedMailData(data any) (string, error) {
	raw, err := json.Marshal(data)
	if err != nil {
		return "", err
	}
	// Escape any literal closing tag inside JSON strings so untrusted content can never break out of <mail_data>.
	safe := strings.ReplaceAll(string(raw), "</mail_data>", `<\/mail_data>`)
	return "<mail_data>" + safe + "</mail_data>", nil
}

func extractJSONObject(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if strings.HasPrefix(trimmed, "```") {
		if newline := strings.IndexByte(trimmed, '\n'); newline >= 0 {
			trimmed = trimmed[newline+1:]
		}
		trimmed = strings.TrimSuffix(strings.TrimSpace(trimmed), "```")
		trimmed = strings.TrimSpace(trimmed)
	}
	start := strings.IndexByte(trimmed, '{')
	end := strings.LastIndexByte(trimmed, '}')
	if start >= 0 && end > start {
		return trimmed[start : end+1]
	}
	return trimmed
}

func mapAIModelError(err error) error {
	if errors.Is(err, ai.ErrDisabled) || errors.Is(err, ai.ErrProviderNotConfigured) {
		return fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	return fmt.Errorf("%w: %v", ErrModelFailed, err)
}
