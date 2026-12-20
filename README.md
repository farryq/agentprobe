# agentprobe

[![npm version](https://img.shields.io/npm/v/@farryq/agentprobe.svg)](https://www.npmjs.com/package/@farryq/agentprobe)
[![CI](https://github.com/farryq/agentprobe/actions/workflows/ci.yml/badge.svg)](https://github.com/farryq/agentprobe/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Zero-dependency **LLM & AI Agent HTTP endpoint smoke-tester, latency profiler (P50/P95) & response contract validator** for OpenAI, Anthropic & Ollama APIs — catch broken gateway deployments, HTTP 5xx/429s, schema drift & slow tail latency before traffic hits prod.

## Quick Start

```bash
# Run self-contained local demo against an ephemeral mock server
npx @farryq/agentprobe --demo

# Probe multiple endpoints from a matrix JSON and emit a Markdown PR table
npx @farryq/agentprobe --matrix targets.json --markdown --ci

# Enforce a P95 latency SLA budget
npx @farryq/agentprobe https://api.openai.com/v1/chat/completions --format openai --model gpt-4o-mini --api-key-env OPENAI_API_KEY --max-p95-ms 1500 --ci

# Validate Anthropic endpoint returns valid JSON
npx @farryq/agentprobe https://api.anthropic.com/v1/messages --format anthropic --model claude-sonnet-4 --api-key-env ANTHROPIC_API_KEY --expect-json --ci
```

## GitHub Actions

```yaml
- uses: farryq/agentprobe@v0.4.0
  with:
    matrix: targets.json
    markdown-summary: "true"
```

## License

MIT © farryq
