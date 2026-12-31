package config

import (
	"fmt"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

func validateAIConfig(aiConfig AIConfig, production bool) error {
	if !aiConfig.Enabled {
		return nil
	}
	if aiConfig.RequestTimeout <= 0 || aiConfig.RequestTimeout > 15*time.Minute {
		return fmt.Errorf("AI_REQUEST_TIMEOUT must be greater than 0 and no more than 15m")
	}
	if aiConfig.MaxInputBytes < 1024 || aiConfig.MaxInputBytes > 16*1024*1024 {
		return fmt.Errorf("AI_MAX_INPUT_BYTES must be between 1024 and 16777216")
	}
	if aiConfig.MaxResponseBytes < 1024 || aiConfig.MaxResponseBytes > 32*1024*1024 {
		return fmt.Errorf("AI_MAX_RESPONSE_BYTES must be between 1024 and 33554432")
	}
	if aiConfig.MaxStreamEventBytes < 1024 || aiConfig.MaxStreamEventBytes > 4*1024*1024 {
		return fmt.Errorf("AI_MAX_STREAM_EVENT_BYTES must be between 1024 and 4194304")
	}
	if int64(aiConfig.MaxStreamEventBytes) > aiConfig.MaxResponseBytes {
		return fmt.Errorf("AI_MAX_STREAM_EVENT_BYTES must not exceed AI_MAX_RESPONSE_BYTES")
	}
	provider := strings.ToLower(strings.TrimSpace(aiConfig.DefaultProvider))
	if !validAIIdentifier(provider, 64) {
		return fmt.Errorf("AI_DEFAULT_PROVIDER must be a valid provider identifier")
	}
	if !validAIIdentifier(strings.TrimSpace(aiConfig.DefaultModel), 256) {
		return fmt.Errorf("AI_DEFAULT_MODEL must be an explicit valid provider model identifier when AI is enabled")
	}
	return validateSelectedAIProvider(provider, aiConfig, production, "AI_DEFAULT_PROVIDER")
}

func validAIIdentifier(value string, maxBytes int) bool {
	if value == "" || len(value) > maxBytes || !utf8.ValidString(value) {
		return false
	}
	for _, char := range value {
		if unicode.IsSpace(char) || unicode.IsControl(char) {
			return false
		}
	}
	return true
}
