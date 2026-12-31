# Security policy

## Reporting a vulnerability

Please report security issues privately. Don't open a public issue or pull request for anything exploitable.

- Use GitHub's private ["Report a vulnerability"](https://github.com/codercops/chatcops/security/advisories/new) form. This is the best way to reach us.
- Or email **hello@codercops.com** with "ChatCops security" in the subject.

Tell us which package and version is affected, how to reproduce the problem, and what someone could do with it.

We aim to reply within a few business days, and we'll keep you updated while we work on a fix. Please give us reasonable time to release it before you publish anything. We'll credit you in the advisory unless you'd rather we didn't.

## Supported versions

Fixes go into the latest release of each `@chatcops/*` package on npm. Older versions don't get separate patches, so update to the latest one.

## In scope

- Every package in `packages/`: the widget, the server and its adapters, core, the store packages, the CLI and ingest.
- The docs site and its live chat at [chat.codercops.com](https://chat.codercops.com).
- The workflows in this repo that build and publish the packages.

We especially want to hear about:

- Cross-site scripting through the widget, for example from a model's reply, a source link or a config value.
- Reading or continuing someone else's conversation, or getting around session tokens or `allowedOrigins`.
- Getting past rate limits or budgets in a way that runs up the site owner's AI bill.
- Leaking provider API keys, session secrets or captured leads.
- Making the server call private addresses through webhooks, tools or ingest.

## Out of scope

- A model giving a wrong or off-topic answer. If a prompt gets it to leak data or call a tool it shouldn't, that is in scope.
- A site that turned protections off, such as `allowAnonymous`, or set no `budgets.globalPerDay`.
- Denial of service by sending a lot of traffic.
- Problems in AI providers or other third party services. Report those to them.

## Running ChatCops safely

The [security page in the docs](https://chat.codercops.com/server/security/) covers what a public chat endpoint exposes and which options protect it.
