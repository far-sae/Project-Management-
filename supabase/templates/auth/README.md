# Account emails for Supabase (TaskCalendar look)

Supabase sends these emails by itself. Paste each template once:

1. Open the Supabase dashboard → **Authentication** → **Emails** (Templates).
2. Choose the template named in the table.
3. Put the subject in **Subject**.
4. Open the file, copy everything, and paste it over the old **Message body** (the HTML source).
5. Press **Save**.

| Template in Supabase | Subject | File |
|---|---|---|
| Confirm sign up | Confirm your email for TaskCalendar | `confirm-signup.html` |
| Reset password | Reset your TaskCalendar password | `reset-password.html` |
| Magic link | Your sign-in link for TaskCalendar | `magic-link.html` |
| Change email address | Confirm your new email address for TaskCalendar | `change-email.html` |
| Invite user | You are invited to TaskCalendar | `invite.html` |
| Reauthentication | Your TaskCalendar code | `reauthentication.html` |

Do not change the words in double curly brackets, like `{{ .ConfirmationURL }}`: Supabase fills them in.

These files are made by `npx tsx scripts/build-auth-email-templates.mts`. Change the words in
`src/lib/email/authTemplates.ts`, run it again, and paste again.
