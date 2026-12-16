# Security

The addresses of the two collectors (the main one and the standby) and
their publishable keys appear in this repository on purpose
(`pipeline/config.py`, `.env.example`). The main collector's key can only
read its public tables: the fetch log, the prune log, the collector's status
and the schedule downloads without their files. These hold the same data the
project publishes. It cannot read the response bodies (those are published
in the Releases), and it cannot write or delete. The standby's key can still
read its response bodies; closing them is prepared and waits for a secret
key of the standby project (`supabase/standby/pending/`).

If you find a way to write to the collector, to read anything that is not
meant to be public, or a secret committed by mistake, please report it
privately through GitHub's "Report a vulnerability" button on the
repository's Security tab, and do not open a public issue. If that button
is not shown, open an issue that says only that you have a security report,
with no details, and we will reach you privately. We will answer as soon as
we can.
