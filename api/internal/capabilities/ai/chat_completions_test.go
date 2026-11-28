package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (fn roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return fn(r)
}

func handlerTransport(h http.HandlerFunc) http.RoundTripper {
	return roundTripFunc(func(r *http.Request) (*http.Response, error) {
		rec := httptest.NewRecorder()
		h(rec, r)
		resp := rec.Result()
		// Ensure Body is tied to request context cancellation for streaming tests.
		bodyBytes, _ := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		resp.Body = io.NopCloser(strings.NewReader(string(bodyBytes)))
		return resp, nil
	})
}

func TestChatCompletionsProviderGenerateTextAndStream(t *testing.T) {
	var seenAuth, seenPath string
	var seenBody chatCompletionsRequest

	transport := handlerTransport(func(w http.ResponseWriter, r *http.Request) {
		seenAuth = r.Header.Get("Authorization")
		seenPath = r.URL.Path
		if err := json.NewDecoder(r.Body).Decode(&seenBody); err != nil {
			t.Errorf("decode body: %v", err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if seenBody.Stream {
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = fmt.Fprintln(w, `data: {"choices":[{"delta":{"content":"Hello "}}]}`)
			_, _ = fmt.Fprintln(w, `data: {"choices":[{"delta":{"content":"Chief of Staff"}}]}`)
			_, _ = fmt.Fprintln(w, `data: [DONE]`)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"id": "chatcmpl-123",
			"model": "gemini-2.5-flash",
			"choices": [{"message": {"role": "assistant", "content": "  {\"category\":\"reply\",\"reason\":\"Needs answer\"}  "}}]
		}`))
	})

	manager := NewManager(Config{
		Enabled:         true,
		DefaultProvider: ProviderGemini,
		DefaultModel:    "gemini-2.5-flash",
		RequestTimeout:  5 * time.Second,
		Gemini: ProviderConfig{
			APIKey:  "gemini-secret-key",
			BaseURL: DefaultGeminiBaseURL,
		},
	})
	manager.providers[ProviderGemini].(*ChatCompletionsProvider).client = &http.Client{Transport: transport}

	if !slices.Contains(manager.ProviderNames(), ProviderGemini) {
		t.Fatalf("ProviderNames() = %v, want %q", manager.ProviderNames(), ProviderGemini)
	}

	resp, err := manager.GenerateText(context.Background(), &TextRequest{
		Instructions: "Return JSON only.",
		Input:        "<mail_data>{\"subject\":\"Hello\"}</mail_data>",
	})
	if err != nil {
		t.Fatalf("GenerateText() error = %v", err)
	}
	if seenAuth != "Bearer gemini-secret-key" || seenPath != "/v1beta/openai/chat/completions" {
		t.Fatalf("auth=%q path=%q", seenAuth, seenPath)
	}
	if len(seenBody.Messages) != 2 || seenBody.Messages[0].Role != "system" || seenBody.Messages[1].Role != "user" {
		t.Fatalf("messages = %+v", seenBody.Messages)
	}
	if resp.Provider != ProviderGemini || resp.Model != "gemini-2.5-flash" || !strings.Contains(resp.Text, `"category":"reply"`) {
		t.Fatalf("resp = %+v", resp)
	}

	stream, err := manager.GenerateTextStream(context.Background(), &TextRequest{
		Input: "Summarize inbox",
	})
	if err != nil {
		t.Fatalf("GenerateTextStream() error = %v", err)
	}
	var sb strings.Builder
	for chunk := range stream {
		if chunk.Err != nil {
			t.Fatalf("stream chunk error = %v", chunk.Err)
		}
		sb.WriteString(chunk.Delta)
	}
	if sb.String() != "Hello Chief of Staff" {
		t.Fatalf("stream text = %q, want %q", sb.String(), "Hello Chief of Staff")
	}
}

func TestManagerOpenAICompatFallbackAndErrors(t *testing.T) {
	transport := handlerTransport(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte(`{"error":"rate limit"}`))
	})

	manager := NewManager(Config{
		Enabled:         true,
		DefaultProvider: ProviderOpenAICompat,
		DefaultModel:    "deepseek-chat",
		OpenAI: ProviderConfig{
			APIKey:  "compat-key",
			BaseURL: "https://provider.example/v1",
		},
	})
	if !slices.Contains(manager.ProviderNames(), ProviderOpenAICompat) {
		t.Fatalf("expected openai_compat to register via OpenAI fallback, got %v", manager.ProviderNames())
	}
	manager.providers[ProviderOpenAICompat].(*ChatCompletionsProvider).client = &http.Client{Transport: transport}

	_, err := manager.GenerateText(context.Background(), &TextRequest{Input: "ping"})
	var providerErr *ProviderError
	if !errors.As(err, &providerErr) || providerErr.Provider != ProviderOpenAICompat || providerErr.StatusCode != http.StatusTooManyRequests || !providerErr.Retryable {
		t.Fatalf("err = %v (%+v), want retryable 429 ProviderError", err, providerErr)
	}

	geminiDefault := NewChatCompletionsProvider(ProviderGemini, ProviderConfig{APIKey: "k"}, 5*time.Second, RequestLimits{})
	if geminiDefault.endpoint != DefaultGeminiBaseURL+"/chat/completions" {
		t.Fatalf("default gemini endpoint = %q", geminiDefault.endpoint)
	}
}
