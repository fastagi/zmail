package ai

import (
	"bufio"
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/fastagi/zmail/api/pkg/tracedhttp"
)

// ChatCompletionsProvider implements text generation against any standard
// OpenAI-compatible /chat/completions HTTP API (including Gemini's OpenAI
// compatibility endpoint, vLLM, DeepSeek, OpenRouter, or OpenAI itself).
//
// Implements both [Provider] (one-shot) and [StreamingProvider] (SSE).
type ChatCompletionsProvider struct {
	name     string
	apiKey   string
	endpoint string
	timeout  time.Duration
	limits   RequestLimits
	client   *http.Client
}

// NewChatCompletionsProvider creates a provider speaking /chat/completions.
func NewChatCompletionsProvider(name string, cfg ProviderConfig, timeout time.Duration, limits RequestLimits) *ChatCompletionsProvider {
	providerName := normalizeProvider(name)
	if providerName == "" {
		providerName = ProviderOpenAICompat
	}
	baseURL := strings.TrimSpace(cfg.BaseURL)
	if baseURL == "" {
		if providerName == ProviderGemini {
			baseURL = DefaultGeminiBaseURL
		} else {
			baseURL = DefaultOpenAIBaseURL
		}
	}
	timeout = normalizeRequestTimeout(timeout)
	limits = normalizeRequestLimits(limits)

	return &ChatCompletionsProvider{
		name:     providerName,
		apiKey:   strings.TrimSpace(cfg.APIKey),
		endpoint: chatCompletionsEndpoint(baseURL),
		timeout:  timeout,
		limits:   limits,
		client:   newNamedProviderHTTPClient(providerName, timeout),
	}
}

func chatCompletionsEndpoint(baseURL string) string {
	parsed, err := url.Parse(strings.TrimSpace(baseURL))
	if err != nil || !parsed.IsAbs() || parsed.Host == "" || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return ""
	}
	if parsed.Scheme != "https" && parsed.Scheme != "http" {
		return ""
	}
	trimmed := strings.TrimRight(parsed.String(), "/")
	if strings.HasSuffix(trimmed, "/chat/completions") {
		return trimmed
	}
	return trimmed + "/chat/completions"
}

func newNamedProviderHTTPClient(providerName string, timeout time.Duration) *http.Client {
	transport := &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: (&net.Dialer{
			Timeout:   min(timeout, 10*time.Second),
			KeepAlive: 30 * time.Second,
		}).DialContext,
		ForceAttemptHTTP2:      true,
		MaxIdleConns:           100,
		MaxIdleConnsPerHost:    10,
		IdleConnTimeout:        90 * time.Second,
		TLSHandshakeTimeout:    min(timeout, 10*time.Second),
		ResponseHeaderTimeout:  timeout,
		ExpectContinueTimeout:  time.Second,
		MaxResponseHeaderBytes: maxProviderResponseHeaderBytes,
		TLSClientConfig: &tls.Config{
			MinVersion: tls.VersionTLS12,
		},
	}
	return &http.Client{
		Transport: tracedhttp.NewTransport(transport, providerName),
		Timeout:   timeout,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return errProviderRedirectBlocked
		},
	}
}

// Name returns the registered provider identifier.
func (p *ChatCompletionsProvider) Name() string {
	if p == nil || p.name == "" {
		return ProviderOpenAICompat
	}
	return p.name
}

// GenerateText executes a one-shot /chat/completions request.
func (p *ChatCompletionsProvider) GenerateText(ctx context.Context, req *TextRequest) (*TextResponse, error) {
	normalized, err := p.prepareRequest(ctx, req)
	if err != nil {
		return nil, err
	}
	payload, err := json.Marshal(p.requestBody(normalized, false))
	if err != nil {
		return nil, fmt.Errorf("%w: encode request: %v", ErrProviderRequestFailed, err)
	}

	reqCtx, cancel := context.WithTimeout(ctx, p.timeout)
	defer cancel()

	httpReq, err := http.NewRequestWithContext(reqCtx, http.MethodPost, p.endpoint, bytes.NewReader(payload))
	if err != nil {
		return nil, fmt.Errorf("%w: build request: %v", ErrProviderRequestFailed, err)
	}
	httpReq.Header.Set("Authorization", "Bearer "+p.apiKey)
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Accept", "application/json")

	httpResp, err := p.client.Do(httpReq)
	if err != nil {
		if reqCtx.Err() != nil {
			return nil, providerRequestError(reqCtx.Err())
		}
		return nil, providerRequestError(err)
	}
	defer httpResp.Body.Close()

	if httpResp.StatusCode < http.StatusOK || httpResp.StatusCode >= http.StatusMultipleChoices {
		drainProviderErrorBody(httpResp.Body)
		return nil, p.statusError(httpResp.StatusCode)
	}
	respBody, err := readProviderBody(httpResp.Body, p.limits.MaxResponseBytes)
	if err != nil {
		return nil, err
	}

	var decoded chatCompletionsResponse
	if len(respBody) > 0 {
		if err := json.Unmarshal(respBody, &decoded); err != nil {
			return nil, fmt.Errorf("%w: decode JSON: %v", ErrInvalidProviderResponse, err)
		}
	}
	text := decoded.outputText()
	if text == "" {
		return nil, ErrEmptyResponseText
	}
	model := strings.TrimSpace(decoded.Model)
	if model == "" {
		model = normalized.Model
	}
	return &TextResponse{
		ProviderResponseID: decoded.ID,
		Provider:           p.Name(),
		Model:              model,
		Text:               text,
	}, nil
}

// GenerateTextStream executes a streaming /chat/completions SSE request.
func (p *ChatCompletionsProvider) GenerateTextStream(ctx context.Context, req *TextRequest) (<-chan StreamChunk, error) {
	normalized, err := p.prepareRequest(ctx, req)
	if err != nil {
		return nil, err
	}
	payload, err := json.Marshal(p.requestBody(normalized, true))
	if err != nil {
		return nil, fmt.Errorf("%w: encode stream request: %v", ErrProviderRequestFailed, err)
	}

	streamCtx, cancel := context.WithTimeout(ctx, p.timeout)
	httpReq, err := http.NewRequestWithContext(streamCtx, http.MethodPost, p.endpoint, bytes.NewReader(payload))
	if err != nil {
		cancel()
		return nil, fmt.Errorf("%w: build stream request: %v", ErrProviderRequestFailed, err)
	}
	httpReq.Header.Set("Authorization", "Bearer "+p.apiKey)
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Accept", "text/event-stream")

	httpResp, err := p.client.Do(httpReq) //nolint:bodyclose // closed in goroutine or error path below
	if err != nil {
		ctxErr := streamCtx.Err()
		cancel()
		if ctxErr != nil {
			return nil, providerRequestError(ctxErr)
		}
		return nil, providerRequestError(err)
	}

	if httpResp.StatusCode < http.StatusOK || httpResp.StatusCode >= http.StatusMultipleChoices {
		defer cancel()
		defer httpResp.Body.Close()
		drainProviderErrorBody(httpResp.Body)
		return nil, p.statusError(httpResp.StatusCode)
	}

	out := make(chan StreamChunk, 16)
	go func() {
		defer httpResp.Body.Close()
		defer cancel()
		defer close(out)

		scanner := bufio.NewScanner(httpResp.Body)
		initialBuffer := min(64*1024, p.limits.MaxStreamEventBytes)
		scanner.Buffer(make([]byte, 0, initialBuffer), p.limits.MaxStreamEventBytes)

		sawFinish := false
		for scanner.Scan() {
			line := scanner.Text()
			if !strings.HasPrefix(line, "data:") {
				continue
			}
			data := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
			if data == "" {
				continue
			}
			if data == "[DONE]" {
				return
			}

			var ev chatCompletionsStreamEvent
			if err := json.Unmarshal([]byte(data), &ev); err != nil {
				sendOrAbort(streamCtx, out, StreamChunk{Err: ErrInvalidProviderResponse})
				return
			}
			if ev.Error != nil {
				sendOrAbort(streamCtx, out, StreamChunk{Err: &ProviderError{Provider: p.Name()}})
				return
			}
			for _, choice := range ev.Choices {
				if choice.Delta.Content != "" {
					if !sendOrAbort(streamCtx, out, StreamChunk{Delta: choice.Delta.Content}) {
						sendTerminal(out, providerRequestError(streamCtx.Err()))
						return
					}
				}
				if choice.FinishReason != nil && *choice.FinishReason != "" {
					sawFinish = true
				}
			}
		}

		if streamCtx.Err() != nil {
			sendTerminal(out, providerRequestError(streamCtx.Err()))
			return
		}
		var timeout interface{ Timeout() bool }
		if errors.As(scanner.Err(), &timeout) && timeout.Timeout() {
			sendTerminal(out, providerRequestError(context.DeadlineExceeded))
			return
		}
		if scanner.Err() != nil {
			sendOrAbort(streamCtx, out, StreamChunk{Err: ErrInvalidProviderResponse})
			return
		}
		if sawFinish {
			return
		}
		sendOrAbort(streamCtx, out, StreamChunk{Err: ErrInvalidProviderResponse})
	}()

	return out, nil
}

func (p *ChatCompletionsProvider) prepareRequest(ctx context.Context, req *TextRequest) (*TextRequest, error) {
	if ctx == nil {
		return nil, ErrContextRequired
	}
	if p == nil || p.apiKey == "" || p.endpoint == "" || p.client == nil {
		return nil, ErrProviderNotConfigured
	}
	if req == nil {
		return nil, ErrInputRequired
	}
	normalized := *req
	if inputExceedsLimit(&normalized, p.limits.MaxInputBytes) {
		return nil, ErrInputTooLarge
	}
	normalizeTextRequest(&normalized)
	if err := validateTextRequest(&normalized, p.limits.MaxInputBytes); err != nil {
		return nil, err
	}
	return &normalized, nil
}

func (p *ChatCompletionsProvider) requestBody(req *TextRequest, stream bool) chatCompletionsRequest {
	messages := make([]chatCompletionsMessage, 0, 2)
	if req.Instructions != "" {
		messages = append(messages, chatCompletionsMessage{
			Role:    "system",
			Content: req.Instructions,
		})
	}
	messages = append(messages, chatCompletionsMessage{
		Role:    "user",
		Content: req.Input,
	})
	return chatCompletionsRequest{
		Model:           req.Model,
		Messages:        messages,
		ReasoningEffort: req.ReasoningEffort,
		Stream:          stream,
	}
}

func (p *ChatCompletionsProvider) statusError(statusCode int) *ProviderError {
	return &ProviderError{
		Provider:   p.Name(),
		StatusCode: statusCode,
		Retryable:  statusCode == http.StatusRequestTimeout || statusCode == http.StatusTooEarly || statusCode == http.StatusTooManyRequests || statusCode >= http.StatusInternalServerError,
	}
}

type chatCompletionsRequest struct {
	Model           string                   `json:"model"`
	Messages        []chatCompletionsMessage `json:"messages"`
	ReasoningEffort string                   `json:"reasoning_effort,omitempty"`
	Stream          bool                     `json:"stream,omitempty"`
}

type chatCompletionsMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type chatCompletionsResponse struct {
	ID      string `json:"id"`
	Model   string `json:"model"`
	Choices []struct {
		Message struct {
			Content json.RawMessage `json:"content"`
		} `json:"message"`
	} `json:"choices"`
}

func (r *chatCompletionsResponse) outputText() string {
	parts := make([]string, 0, len(r.Choices))
	for _, choice := range r.Choices {
		raw := bytes.TrimSpace(choice.Message.Content)
		if len(raw) == 0 || bytes.Equal(raw, []byte("null")) {
			continue
		}
		var text string
		if err := json.Unmarshal(raw, &text); err == nil {
			if trimmed := strings.TrimSpace(text); trimmed != "" {
				parts = append(parts, trimmed)
			}
			continue
		}
		var blocks []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		}
		if err := json.Unmarshal(raw, &blocks); err == nil {
			for _, block := range blocks {
				if trimmed := strings.TrimSpace(block.Text); trimmed != "" {
					parts = append(parts, trimmed)
				}
			}
		}
	}
	return strings.Join(parts, "\n")
}

type chatCompletionsStreamEvent struct {
	Error *struct {
		Message string `json:"message"`
	} `json:"error,omitempty"`
	Choices []struct {
		Delta struct {
			Content string `json:"content"`
		} `json:"delta"`
		FinishReason *string `json:"finish_reason"`
	} `json:"choices"`
}
