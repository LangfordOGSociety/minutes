# MCP endpoint

`POST /mcp` speaks the Model Context Protocol (streamable HTTP, JSON-RPC 2.0, plain JSON replies, no sessions) so an AI assistant can ask about meetings. It is public and read only: it returns what the public site shows and nothing else (no hidden or unreviewed meetings, no join passcodes, no feed or capture details). No sign-in, no cookies. 120 calls a minute per client (twice `SEARCHES_PER_MINUTE`). CORS is open.

Dates and times are local to the server's timezone (`TZ`, Pacific for Langford, Saanich and Colwood); every result says which.

## Tools

| tool | what it answers |
|---|---|
| `list_municipalities` | Which municipalities and bodies exist, with counts of upcoming, past and transcribed meetings. Use it for the exact names. |
| `find_meetings` | Meetings by `municipality` (partial name ok), `body`, `date` or `from`/`to` (YYYY-MM-DD, local, inclusive), time of day (`after_time`, `before_time`, HH:MM 24-hour), `when` (upcoming, past, all), `query`, `limit`, `offset`. No dates means what is coming up. |
| `get_meeting` | One meeting: status, the city's agenda and documents, how to join while it is upcoming or live, video, length, public history (moved, cancelled, documents added). |
| `get_transcript` | The transcript as `[hh:mm:ss] Speaker: text` lines, optionally a stretch (`from_seconds`, `to_seconds`), in pieces of `max_chars` with `nextFromSeconds` to continue. |
| `search_transcripts` | Passages where something was said, by `query`, optionally `municipality`, `body`, `from`, `to`; each with the meeting, speaker, second and a link that starts the video there. |

Bad arguments come back as a tool result with `isError: true` and a sentence saying what to fix, not a protocol error.

## Connect

Claude Code: `claude mcp add --transport http minutes https://minutes.emc2.build/mcp`. Any client that supports remote streamable HTTP servers takes the same URL. Try it by hand:

    curl -s https://minutes.emc2.build/mcp -H 'content-type: application/json' \
      -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"find_meetings","arguments":{"municipality":"Saanich","from":"2026-12-01","to":"2026-12-31","after_time":"18:00"}}}'

## Code

`src/mcp.ts` is the protocol and the tools over a `McpBackend` of already-public data; `serve.ts` builds that backend from the public snapshot, the public history, the named transcript and the listed search index. A new tool is an entry in `TOOLS`; keep it to public data and keep the arguments validated (`str`, `num`, `dayArg`, `clockArg`).
