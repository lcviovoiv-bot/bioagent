# Personalization and memory

> Set persistent preferences and project-specific instructions

BioAgent follows instructions at three scopes: the task you're in, your own
personal instructions, and a project's settings. Choose the narrowest scope
that fits the instruction. For the rest of your account settings, see
[Manage your account and usage](/docs/account/manage-account).

## Choose the right scope

| Scope | Applies to | Where to set it |
| - | - | - |
| Conversation context | One task | Earlier messages, attached files and generated results in that task |
| Personal instructions | All your tasks in the active workspace | **Settings → Personalization → Custom Instructions** |
| Project settings | New tasks in one project | **Settings → Projects** |

Project instructions are more specific than personal instructions.

## Conversation context

Within a task, BioAgent can use earlier messages, attached files and generated
results. Keep follow-up refinements in the same task:

```text
Use the same filtered cohort, but stratify the result by treatment arm.
```

Start a new task when the goal or evidence boundary changes substantially.

## Personal instructions

Add lasting preferences, such as:

* your preferred programming language
* the figure or report format you want
* terminology and units to use
* response conventions you want across tasks

To add one:

1. Open **Settings** and select **Personalization**.
2. Under **Custom Instructions**, type an instruction in **Add new entry...**.
3. Select **+** to add it to the list.
4. Select **Save Changes**.

Personal instructions are stored for your user in the active workspace and are
included when BioAgent starts work. You can edit or remove them at any time. For
more on editing them, see
[Manage your account and usage](/docs/account/manage-account).

> [!TIP]
>
> Write preferences as direct instructions: “Use R for statistical analysis” is
> clearer than “I sometimes prefer R.”

## Project settings

For context or instructions that apply to one project only, use project
settings. They're captured by new tasks and don't rewrite existing
conversations. To set them up, see
[Projects and Drive](/docs/features/projects-and-drive#project-settings).

## What not to store

> [!WARNING]
>
> Don't put passwords, API keys, access tokens, private keys or other credentials
> in personal or project instructions. Use approved connection and
> secret-management flows instead.

## FAQs

> [accordion] Should a preference go in my personal instructions or the project's?
>
> Use the narrowest scope that fits. If it applies to all your work, add it to
> your personal instructions. If it applies to one project only, put it in
> that project's settings.

> [accordion] Will changing project settings affect tasks I've already started?
>
> No. Project settings are captured by new tasks and don't rewrite existing
> conversations.

> [accordion] Can I store an API key in my instructions so BioAgent can use it?
>
> No. Don't put credentials in instructions. Use approved connection and
> secret-management flows instead.

## Related guides

> [card] [Manage your account and usage](/docs/account/manage-account)
>
> Change preferences, models, usage and your profile.

> [card] [Projects and Drive](/docs/features/projects-and-drive)
>
> Set context and instructions for one project.

> [card] [How to prompt](/docs/how-to-prompt)
>
> Write requests BioAgent can act on the first time.
