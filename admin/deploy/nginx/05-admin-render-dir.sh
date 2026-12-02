#!/bin/sh
# Create the writable render target for the envsubst entrypoint (/tmp is the only writable path)
# and render trusted-proxy real_ip/geo includes from ADMIN_TRUSTED_PROXIES.
set -eu

out_dir="${NGINX_ENVSUBST_OUTPUT_DIR:-/tmp/nginx}"
mkdir -p "${out_dir}"

real_ip_header="${ADMIN_REAL_IP_HEADER:-X-Real-IP}"
case "${real_ip_header}" in
  X-Real-IP|X-Forwarded-For) ;;
  *)
    echo "ADMIN_REAL_IP_HEADER must be X-Real-IP or X-Forwarded-For (got: ${real_ip_header})" >&2
    exit 1
    ;;
esac

geo_file="${out_dir}/trusted-proxy-geo.inc"
realip_file="${out_dir}/trusted-proxies.inc"
raw_proxies="${ADMIN_TRUSTED_PROXIES:-}"

validate_proxy_entry() {
  awk -v entry="$1" '
    function is_ipv4(ip,    parts, n, i) {
      n = split(ip, parts, ".")
      if (n != 4) return 0
      for (i = 1; i <= 4; i++) {
        if (parts[i] !~ /^[0-9]{1,3}$/) return 0
        if (length(parts[i]) > 1 && substr(parts[i], 1, 1) == "0") return 0
        if ((parts[i] + 0) > 255) return 0
      }
      return 1
    }
    function is_ipv6(ip,    halves, n, left, right, ln, rn, i, groups) {
      if (ip !~ /^[0-9A-Fa-f:]+$/) return 0
      if (index(ip, ":::") > 0) return 0
      if (gsub(/::/, "::", ip) > 1) return 0
      if (index(ip, "::") > 0) {
        n = split(ip, halves, "::")
        ln = (halves[1] == "") ? 0 : split(halves[1], left, ":")
        rn = (halves[2] == "") ? 0 : split(halves[2], right, ":")
        if (ln + rn >= 8) return 0
        for (i = 1; i <= ln; i++) if (left[i] !~ /^[0-9A-Fa-f]{1,4}$/) return 0
        for (i = 1; i <= rn; i++) if (right[i] !~ /^[0-9A-Fa-f]{1,4}$/) return 0
        return 1
      }
      n = split(ip, groups, ":")
      if (n != 8) return 0
      for (i = 1; i <= 8; i++) if (groups[i] !~ /^[0-9A-Fa-f]{1,4}$/) return 0
      return 1
    }
    BEGIN {
      if (entry == "" || entry ~ /[[:space:];{}'\''"\\]/) exit 1
      n = split(entry, parts, "/")
      if (n > 2) exit 1
      addr = parts[1]
      has_prefix = (n == 2)
      prefix = has_prefix ? parts[2] : ""
      if (has_prefix && prefix !~ /^[0-9]{1,3}$/) exit 1
      if (is_ipv4(addr)) {
        if (has_prefix) {
          p = prefix + 0
          if (p <= 0 || p > 32) exit 1
        }
        exit 0
      }
      if (is_ipv6(addr)) {
        if (has_prefix) {
          p = prefix + 0
          if (p <= 0 || p > 128) exit 1
        }
        exit 0
      }
      exit 1
    }
  '
}

{
  printf '# Rendered at startup from ADMIN_TRUSTED_PROXIES.\n'
  printf 'geo $realip_remote_addr $admin_trusted_proxy {\n'
  printf '    default 0;\n'
} > "${geo_file}"

printf '# Rendered at startup from ADMIN_TRUSTED_PROXIES.\n' > "${realip_file}"

if [ -n "${raw_proxies}" ]; then
  # Reject trailing commas or empty comma-separated entries.
  case ",${raw_proxies}," in
    *,,*)
      echo "ADMIN_TRUSTED_PROXIES contains an empty entry" >&2
      exit 1
      ;;
  esac

  old_ifs="${IFS}"
  IFS=","
  set -f
  for raw_entry in ${raw_proxies}; do
    entry="$(printf '%s' "${raw_entry}" | awk '{ gsub(/^[ \t]+|[ \t]+$/, ""); print }')"
    if ! validate_proxy_entry "${entry}"; then
      echo "Invalid ADMIN_TRUSTED_PROXIES entry: ${raw_entry}" >&2
      exit 1
    fi
    printf '    %s 1;\n' "${entry}" >> "${geo_file}"
    printf 'set_real_ip_from %s;\n' "${entry}" >> "${realip_file}"
  done
  set +f
  IFS="${old_ifs}"

  printf 'real_ip_header %s;\n' "${real_ip_header}" >> "${realip_file}"
  printf 'real_ip_recursive on;\n' >> "${realip_file}"
fi

printf '}\n' >> "${geo_file}"
