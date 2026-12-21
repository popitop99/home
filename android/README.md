# EnCasa Android
Client Android designed for daily and weekly calendars and exchanges; no administration of planning in the app. It uses the existing home-api and the same Supabase authentication as GitHub Pages. Local demo data is isolated and discarded on process restart.

Build with Android SDK 35 + JDK 17: `bash android/build.sh`. Output: `android/out/EnCasa.apk`. Android 8+ (requires a current Android System WebView). The GitHub Actions workflow produces a signed test APK. The cached debug signing key is not a production distribution key; future releases should use a private persistent production key. No service role key or database credentials are packaged. No push notifications; in-app notices refresh when foregrounded and every minute.

Version 1.1 uses the same restricted-day and task-specific scheduling logic as the web and API. Refresh the calendar with the Actualizar button, when returning to the app, or automatically every minute. The update retains the existing package and test signing certificate. A new APK must be installed when the bundled scheduling algorithm changes.
