# Third-party notices

The project’s original work is under the [MIT license](LICENSE). The vendored skills carry the following notices.

| Vendored path | Pinned upstream source | Local changes | License |
| --- | --- | --- | --- |
| [.agents/skills/pocketbase-best-practices](.agents/skills/pocketbase-best-practices) | [greendesertsnow/pocketbase-skills at 6565fa0](https://github.com/greendesertsnow/pocketbase-skills/tree/6565fa03a8356bfc3127b1e7d086787a19e71813/skills/pocketbase-best-practices) | Copied the upstream root license into the skill. Two deployment examples generate a key using OpenSSL. | [MIT](.agents/skills/pocketbase-best-practices/LICENSE) |
| [.agents/skills/htmx-guidance](.agents/skills/htmx-guidance) | [bigskysoftware/htmx at b3ad39a](https://github.com/bigskysoftware/htmx/blob/b3ad39a947fe6ee48dd5e9958959e24964dac430/dist/skills/htmx-guidance.md) | Installed the upstream Markdown as SKILL.md alongside the upstream root license. | [Zero-Clause BSD](.agents/skills/htmx-guidance/LICENSE) |
| [.agents/skills/htmx-debugging](.agents/skills/htmx-debugging) | [bigskysoftware/htmx at b3ad39a](https://github.com/bigskysoftware/htmx/blob/b3ad39a947fe6ee48dd5e9958959e24964dac430/dist/skills/htmx-debugging.md) | Installed the upstream Markdown as SKILL.md alongside the upstream root license. | [Zero-Clause BSD](.agents/skills/htmx-debugging/LICENSE) |
| [.agents/skills/mastra](.agents/skills/mastra) | [mastra-ai/skills at c3d736d](https://github.com/mastra-ai/skills/tree/c3d736d05ed950b679cbd34842a851d867534cf7/skills/mastra) | Copied the upstream root license notice into the skill. | [Upstream Apache 2.0 notice](.agents/skills/mastra/LICENSE) and [full Apache 2.0 license](LICENSES/Apache-2.0.txt) |

The preparation script downloads [PocketBase 0.40.6](https://github.com/pocketbase/pocketbase/releases/tag/v0.40.6) and [HTMX 4.0.2](https://github.com/bigskysoftware/htmx/releases/tag/v4.0.2) and verifies the [pinned SHA-256 digests](engine/package-assets/pins.json).
