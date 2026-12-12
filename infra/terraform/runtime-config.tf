# Runtime config store (AWS Secrets Manager). Injected into the API task at
# runtime — never baked into the image. The DB superuser URL (migrations) and the
# non-superuser app-role URL (RLS at runtime) are both stored here. Fill the
# external values after `apply` — see README. STRIPE MUST be a TEST key
# (sk_test_...) until go-live is approved.

locals {
  database_url     = "postgres://${var.db_username}:${random_password.db.result}@${aws_db_instance.main.address}:5432/${var.db_name}"
  app_database_url = "postgres://tovira_app:${random_password.app_db.result}@${aws_db_instance.main.address}:5432/${var.db_name}"
}

resource "random_password" "app_db" {
  length  = 32
  special = false
}

resource "aws_secretsmanager_secret" "app" {
  name = "tovira/${var.env}/app"
}

resource "aws_secretsmanager_secret_version" "app" {
  secret_id = aws_secretsmanager_secret.app.id
  secret_string = jsonencode({
    DATABASE_URL     = local.database_url
    APP_DATABASE_URL = local.app_database_url
    APP_DB_PASSWORD  = random_password.app_db.result
    # Fill these after apply (via scripts/load-runtime-config.sh). STRIPE stays
    # TEST MODE until go-live.
    ANTHROPIC_API_KEY      = "REPLACE_ME"
    GROQ_API_KEY           = "REPLACE_ME"
    STRIPE_SECRET_KEY      = "sk_test_REPLACE_ME"
    STRIPE_WEBHOOK_SECRET  = "whsec_REPLACE_ME"
    STRIPE_PRICE_ID        = "price_REPLACE_ME"
    STRIPE_ANNUAL_PRICE_ID = "price_REPLACE_ME_annual"
    VAPID_PUBLIC_KEY       = "REPLACE_ME"
    VAPID_PRIVATE_KEY      = "REPLACE_ME"
    # Transactional email (SES). Leave EMAIL_SENDER=stub until the SES domain in
    # ses.tf is verified; then set ses + a verified sender and the public app URL.
    EMAIL_SENDER   = "stub"
    EMAIL_FROM     = "Tovira <no-reply@tovira.app>"
    SES_REGION     = var.region
    RESEND_API_KEY = "REPLACE_ME"
    APP_BASE_URL   = "https://REPLACE_ME"
    # [OPS-VISIBILITY] Bearer token for /ops/* + the identifying /health body. Seeded here so a FRESH
    # env has the key present before ecs.tf's secret ref is applied (else the task can't start). On an
    # EXISTING env this placeholder is NOT written (ignore_changes below) — add the real key manually
    # FIRST, then apply. Generate with `openssl rand -hex 32`.
    OPS_TOKEN = "REPLACE_ME"
    # [P45] Seeded for a FRESH env only (ignore_changes below); on prod add the real keys manually FIRST.
    ADMIN_EMAILS   = "REPLACE_ME"
    EXPLEE_API_KEY = "REPLACE_ME"
    # [P46-6c.1] Generate with `openssl rand -hex 32`; on prod add the real key manually FIRST.
    ADMIN_TOTP_KEY = "REPLACE_ME"
    # [P72-1] WhatsApp, seeded EMPTY (not a guessable placeholder): with no keys the webhook isn't built (404).
    WHATSAPP_ACCESS_TOKEN     = ""
    WHATSAPP_APP_SECRET       = ""
    WHATSAPP_VERIFY_TOKEN     = ""
    WHATSAPP_TEST_NUMBER_ID   = ""
    WHATSAPP_TEST_BUSINESS_ID = ""
    WHATSAPP_REAL_NUMBER_ID   = ""
    WHATSAPP_REAL_BUSINESS_ID = ""
    # [P100] Connect WhatsApp, seeded EMPTY: with no keys nothing is built (every route a 404).
    WA_CONNECT_APP_ID       = ""
    WA_CONNECT_CONFIG_ID    = ""
    WA_CONNECT_APP_SECRET   = ""
    WA_CONNECT_VERIFY_TOKEN = ""
    WA_CONNECT_TOKEN_KEY    = ""
  })

  lifecycle {
    # Let humans/CI rotate the external keys without Terraform reverting them.
    ignore_changes = [secret_string]
  }
}
