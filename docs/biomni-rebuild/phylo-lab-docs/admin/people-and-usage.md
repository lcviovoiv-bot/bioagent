# Manage people and usage

> Change who has access and what role they hold, follow credit use across your organization and set limits on how much people can use

As a workspace admin or owner you decide who can use BioAgent, what role they
hold and how many credits they can spend. Use this page to onboard a group,
remove someone who left or check how your organization uses the product.

> [!NOTE]
>
> Available on Team and Enterprise workspaces, to admins and owners. Organization
> Settings, the credit pool, usage policies and Organization Insights are
> Enterprise only.

## Add and manage people

Where you manage people depends on your workspace.

| Workspace | Where to go |
| - | - |
| **Team** | Switch to the team workspace, then **Settings → Members**. |
| **Enterprise** | Profile menu → **Organization Settings** → **Users**. |

### In a Team workspace

* **Invite someone:** see [Set up your team](/docs/admin/set-up-your-team#invite-colleagues).
* **Change a role:** under **Team Members**, choose **Member** or **Admin** next
  to the person. You can't change your own role or the owner's.
* **Remove someone:** select the delete icon next to the person, then
  **Remove** in **Remove team member?** They lose access to all data in the
  team workspace. Their personal workspace is not affected.

### In Organization Settings

> [!NOTE]
>
> Enterprise only.

By default, people join through your company sign-in (SSO) the first time they
sign in, so there is no invite button. If your organization adds people by
invitation instead, you also see **Invite users** and can deactivate users.

Find people:

1. Open **Organization Settings → Users**.
2. Type a name or email in **Search users**.
3. To narrow the list, open the filter and choose **Admins**, a
   **Department** or an **Upload access** state.

Change a role or department:

1. Select the edit icon next to the person.
2. In **Edit member**, choose a **Role** (**Member** or **Admin**) and, if
   shown, a **Department**.
3. Save your changes.

If your organization restricts uploads, **Edit member** also shows **Allow
this user to upload data**. See
[Set data and tool policies](/docs/admin/data-and-tool-policies#control-who-can-upload-data).

Invite a group at once (invitation mode only):

1. Select **Invite users**.
2. Paste addresses under **Enter emails**, or choose **Upload spreadsheet** and
   pick a CSV or Excel file with an Email column and, optionally, a Department
   column. A spreadsheet can hold up to 250 people.
3. Optionally set a **Department** and choose a **Role**.
4. Select **Send invitation**.

Deactivate someone who left (invitation mode only):

1. Select the deactivate icon next to the person.
2. Confirm with **Deactivate user**.

> [!WARNING]
>
> A deactivated user can no longer sign in, and their existing organization
> data is archived. To restore access, invite them again.

## Track usage

In a Team workspace, **Settings → Usage** shows your own daily usage. Limits
apply to each member separately, not to a shared pool. Per-person reporting is
Enterprise only.

In Enterprise, open **Organization Settings → Usage**:

| Card | What it shows |
| - | - |
| **Credit Pool** | Credits used against your contract's committed credits for the contract dates, plus **Remaining** and **Overage**. |
| **Daily Consumption** | A chart of credits per day. Use **Date range** to change the period and **Filter users** to focus on some people. |
| **Usage by User** | Credits used per person. Select **Download** and choose **CSV (.csv)** or **Excel (.xlsx)** to export. |

## Set usage limits

### Pause expensive messages

The **Single message limit** pauses any single message that would use too
much. Members see the limit but can't change it.

| Workspace | Where | How it's set |
| - | - | - |
| **Team** | **Settings → Usage** | A share of each member's daily limit. |
| **Enterprise** | **Organization Settings → Usage**, under **Usage Limits** | A number of credits. |

Enter a value and select **Save**. If you don't see the card, the limit isn't
available for your workspace.

### Cap credits with usage policies

> [!NOTE]
>
> Enterprise only.

A usage policy caps how many credits a member can use per day, week or calendar
month. Each member is on one policy. The default policy applies to anyone
without a policy of their own.

1. Open **Organization Settings → Usage** and scroll to **Usage Limits**.
2. Under **Usage policies**, select **Create policy**.
3. Enter a **Policy name**, such as the group it's for.
4. For each period you want to cap, clear **Unlimited** and enter credits in
   **Daily limit**, **Weekly limit** or **Monthly limit**.
5. Select **Create policy**.

To put people on a policy:

1. In **Member caps**, select the members.
2. Select **Set policy…** and choose the policy.

Whichever limit a member reaches first blocks their usage until it resets.
Deleting a policy moves its members to the default policy.

## Check adoption

> [!NOTE]
>
> Enterprise only. BioAgent grants access to Organization Insights per admin, so ask
> your BioAgent contact if you don't see it.

1. Open the profile menu and select **Organization Insights**.
2. Read **Total Users**, **Users with sessions** and **Avg Sessions/User** for
   the last 30 days.
3. Use the **Users** table to see each person's activity. Search by name or
   email.
4. Select **Download CSV** to share the numbers.

## FAQs

> [accordion] Why can't I find the Invite users button?
>
> Your organization adds people through company sign-in (SSO). New people
> appear in **Users** after they sign in for the first time.

> [accordion] Do team members share one pool of credits?
>
> No. In a Team workspace each member has their own daily allowance. In
> Enterprise, everyone draws on the contract's credit pool, and usage
> policies cap individuals.

> [accordion] What does a member see when they hit a limit?
>
> A message that reaches the single message limit pauses. A member who
> reaches a usage policy cap can't use more credits until that period
> resets.

> [accordion] Can I see what someone asked BioAgent?
>
> Only in Enterprise, and only if BioAgent has given you Organization Insights
> access that includes reading conversations. Admins can't grant it to
> themselves.

## Related guides

> [card] [Set up your team](/docs/admin/set-up-your-team)
>
> Create a Team workspace and invite colleagues.

> [card] [Set data and tool policies](/docs/admin/data-and-tool-policies)
>
> Control uploads, internet access and connectors.

> [card] [Pricing FAQ](/docs/pricing-faq)
>
> Plans, seats and usage limits.

> [card] [Manage your account and usage](/docs/account/manage-account)
>
> Check your own usage and settings.
