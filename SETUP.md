# Ground Up HR: setup (GitHub Pages + Supabase)

About 20 minutes. Do steps 1 to 5, then send Claude the two values from step 5. Claude does the rest.

## 1. GitHub (hosts the website)
1. Sign in at https://github.com (or create a free account).
2. Click **+** (top right) > **New repository**.
   - Name: `ground-up-hr`
   - Visibility: **Public**. GitHub Pages is free only for public repositories. The code holds no passwords or employee data; all data stays in Supabase behind the security rules.
   - Leave everything else empty and click **Create repository**.

## 2. Supabase (logins, database, files)
1. Sign in at https://supabase.com (or create a free account) > **New project**.
   - Name: `ground-up-hr`
   - Database password: click **Generate**, then save it somewhere safe (you will rarely need it).
   - Region: **South Asia (Mumbai)**, the closest to the UAE.
2. Wait about 2 minutes until the project is ready.

## 3. Database and security rules
1. Left menu: **SQL Editor** > **New query**.
2. Open `supabase/schema.sql` from this project, copy all of it, paste, and click **Run**. It should say "Success".
3. Left menu: **Authentication** > **Sign In / Providers** (or **Providers** > **Email**):
   - Turn **OFF** "Allow new users to sign up". Only HR creates logins.
   - Keep the Email provider itself **ON** (usernames use it behind the scenes; no emails are sent).

## 4. Your own login (first Top Management)
1. **Authentication** > **Users** > **Add user** > **Create new user**:
   - Email: `yourusername@staff.groundupuae.com` (for example `abdullah@staff.groundupuae.com`)
   - Password: your choice (8+ characters)
   - **Auto Confirm User**: ON
2. **SQL Editor** > **New query**, run (with your own username and name):
   ```sql
   select public.gu_first_top('abdullah', 'Abdullah');
   ```
   It should say "Done: Abdullah is Top Management."
3. You sign in with just the username (`abdullah`) and that password.

## 5. Staff login tool and connection values
1. Left menu: **Edge Functions** > **Deploy a new function** > **Via Editor**.
   - Name: `hr-users`
   - Replace the sample code with all of `supabase/functions/hr-users/index.ts`, then **Deploy**.
2. Left menu: **Project Settings** > **API** (or the **Connect** button at the top). Copy:
   - **Project URL** (looks like `https://abcd1234.supabase.co`)
   - **anon / publishable key** (a long text). This key is meant to be public.
   - Never share the **service_role / secret** key with anyone.
3. Send Claude the Project URL and the anon key.

## 6. Claude then
- puts the two values in `docs/config.js`
- sends the code to your GitHub repository (Git will open a GitHub sign-in window once: sign in there yourself)
- turns on GitHub Pages: your site will be `https://<your-github-name>.github.io/ground-up-hr/`
- moves your records from the Claude version once each person has a login

## Day to day
- **Add a person:** Management > Staff logins > Create login. Give them the username and starting password; they choose their own password at first sign-in. Then link the login in their employee record (Job details > Notice board account).
- **Forgotten password:** Staff logins > Reset password.
- **Someone leaves:** Staff logins > Switch off.
- **Change the app:** ask Claude. It edits `src/index.html`, runs `node build.mjs`, and sends the update to GitHub; the site updates within a minute or two.
