---
"@chatcops/core": minor
"@chatcops/server": minor
---

On a site in several languages, a bot without embeddings answers from pages in the visitor's language. Before, words that are the same in every language, such as option names, could find a page in another one. `RetrievalQuery` has a `locale`, which the server sets from the chat's language, so your own retrievers can use it too.
