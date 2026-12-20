# Supabase auth email templates

These are the emails Supabase sends through Resend (from herman@poopprofit.com) when someone signs in with email.
Google sign-in sends no email.

| File | Supabase template | When it's sent | Subject to use |
|---|---|---|---|
| `confirm-signup.html` | Confirm signup | First time an email address signs in | Confirm your email for Poop Profit |
| `magic-link.html` | Magic Link | Every email sign-in after that | Your Poop Profit sign-in link |

Images load from `https://www.poopprofit.com/email/` (`email/herman.png`, `email/logo.png`), so this folder has to be
live on the site before the templates are pasted in.

Supabase doesn't read these files. To change an email: edit the file here, then paste the whole file into
Supabase Dashboard > Authentication > Emails > (template) > Source, set the subject, and Save.
