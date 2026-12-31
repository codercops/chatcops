---
"@chatcops/core": minor
"@chatcops/server": minor
---

Bots without an embedder find pages for questions asked in other words or another language. When no page has most of the question's words, `keywordRetriever` and `indexFileRetriever` ask the bot's model for the words the right page might use, and search with those too. It's one short request, charged to your budgets, and `askModel: false` turns it off. Your own retrievers can ask the model the same way with `query.ask`.
