# Privacy Policy

Effective: 2026-12-22

webmail-client is a personal, self-hosted Gmail client. Its only user is its author, GitHub user [jeffrutledge](https://github.com/jeffrutledge). It is not offered to the public. If you are not its author, do not sign in to it.

## What the app accesses

When you sign in with Google, the app asks for:

- `https://www.googleapis.com/auth/gmail.modify`: to read, search, label, archive and trash messages, manage drafts, and send mail on your behalf, through the Gmail API.
- `https://www.googleapis.com/auth/contacts.readonly` and `https://www.googleapis.com/auth/contacts.other.readonly` (optional): to read the names and email addresses of your Google contacts, through the People API, for address completion while composing. Contacts are never modified.

## Where data is stored

The app runs entirely on the user's own computer. Its backend binds to localhost only.

- The OAuth refresh token, hashed session identifiers and the list of senders whose images are allowed are stored in a local file readable only by the user's account.
- Contact names and addresses, from Google Contacts and from the headers of recent mail, are kept in the backend's memory for up to an hour for address completion. They are not written to disk.
- Message content is fetched from Gmail when it is displayed. It is not stored by the app beyond the browser's ordinary memory and cache.
- The OAuth refresh token is never sent to the browser.

## Sharing

The app sends no data to anyone except Google, through the Gmail and People APIs, as needed to carry out what the user asks it to do. There are no analytics, no advertising, no tracking and no other third-party services. Remote images and other remote content in emails are blocked by default, so opening a message does not notify its sender.

## Google API Services User Data Policy

The app's use of information received from Google APIs follows the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements. Gmail and contacts data is used only to provide the email client's features to the user. It is not transferred to others, used for advertising or used to train AI or machine learning models, and no human other than the user reads it.

## Revoking access and deleting data

- Revoke the app's access at any time at <https://myaccount.google.com/permissions>.
- Delete all locally stored data by deleting the app's data directory (`data/` by default, or `DATA_DIR`).

## Changes

Changes to this policy are recorded in this repository's history.

## Contact

Open an issue at <https://github.com/jeffrutledge/webmail-client/issues>.
