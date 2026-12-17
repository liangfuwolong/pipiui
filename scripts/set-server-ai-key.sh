#!/usr/bin/env bash
set -euo pipefail

secret_dir=/opt/pipiui/secrets
secret_file="$secret_dir/ai-worker.env"
base_url=https://api.hilinkup.com/v1

umask 077
install -d -m 700 "$secret_dir"
printf '请输入新建的 API Key（输入不会回显）：' >&2
IFS= read -r -s api_key
printf '\n' >&2

if [[ ${#api_key} -lt 24 || "$api_key" == *$'\n'* || "$api_key" == *$'\r'* ]]; then
  unset api_key
  printf 'Key 格式无效，未保存。\n' >&2
  exit 1
fi

temporary_file=$(mktemp "$secret_dir/.ai-worker.env.XXXXXX")
trap 'unset api_key; rm -f "$temporary_file"' EXIT
chmod 600 "$temporary_file"
printf 'OPENAI_BASE_URL=%s\nOPENAI_API_KEY=%s\n' "$base_url" "$api_key" > "$temporary_file"
unset api_key
mv -f "$temporary_file" "$secret_file"
trap - EXIT
printf '已保存到 %s；权限 600，Key 未回显。\n' "$secret_file" >&2
