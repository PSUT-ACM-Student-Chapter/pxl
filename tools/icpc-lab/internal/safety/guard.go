package safety

import (
	"fmt"
	"net/url"
	"strings"
)

const blockedProductionDomain = "psutacm.com"

// ValidateTargetURL ensures icpc-lab can NEVER accidentally fire load or chaos against
// production PSUT ACM hosts (*.psutacm.com) or URLs with embedded credentials.
func ValidateTargetURL(raw, label string) (string, error) {
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	if trimmed == "" {
		return "", fmt.Errorf("%s URL is required", label)
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", fmt.Errorf("invalid %s URL: must use http:// or https:// with a host", label)
	}
	if parsed.User != nil {
		return "", fmt.Errorf("invalid %s URL: embedded credentials are not allowed", label)
	}
	host := strings.ToLower(strings.TrimRight(parsed.Hostname(), "."))
	if host == "" {
		return "", fmt.Errorf("invalid %s URL: missing hostname", label)
	}
	if host == blockedProductionDomain || strings.HasSuffix(host, "."+blockedProductionDomain) {
		return "", fmt.Errorf("SAFETY BLOCK: refusing to target production domain %q — use local Docker or a dedicated staging VPS outside psutacm.com", host)
	}
	return trimmed, nil
}
