terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

# Placeholder Secrets Manager secrets — values are replaced after apply.
# Names align with packages/foundation-trust SECRET_ENV_NAMES / prefixes.

resource "aws_secretsmanager_secret" "database_url" {
  name                    = "${var.shared_prefix}/DATABASE_URL"
  description             = "Postgres DATABASE_URL for api + worker"
  recovery_window_in_days = var.recovery_window_in_days

  tags = merge(var.tags, {
    Name = "${var.name}-database-url"
  })
}

resource "aws_secretsmanager_secret_version" "database_url" {
  secret_id     = aws_secretsmanager_secret.database_url.id
  secret_string = var.database_url
}

resource "aws_secretsmanager_secret" "app_shared" {
  name                    = "${var.shared_prefix}/app"
  description             = "Shared app secrets JSON (channel / auth placeholders)"
  recovery_window_in_days = var.recovery_window_in_days

  tags = merge(var.tags, {
    Name = "${var.name}-app-shared"
  })
}

resource "aws_secretsmanager_secret_version" "app_shared" {
  secret_id = aws_secretsmanager_secret.app_shared.id
  secret_string = jsonencode({
    WEBHOOK_SECRET              = "REPLACE_ME"
    TWILIO_AUTH_TOKEN           = "REPLACE_ME"
    TWILIO_ACCOUNT_SID          = "REPLACE_ME"
    TWILIO_SMS_FROM             = "REPLACE_ME"
    TWILIO_WHATSAPP_FROM        = "REPLACE_ME"
    TWILIO_WEBHOOK_SECRET       = "REPLACE_ME"
    POSTMARK_SERVER_TOKEN       = "REPLACE_ME"
    POSTMARK_WEBHOOK_SECRET     = "REPLACE_ME"
    PUBLIC_WEBHOOK_BASE_URL     = "REPLACE_ME"
    ANTHROPIC_API_KEY           = "REPLACE_ME"
    CLERK_SECRET_KEY            = "REPLACE_ME"
    AUTH0_DOMAIN                = "REPLACE_ME"
    AUTH0_AUDIENCE              = "REPLACE_ME"
    CONFLUENCE_BASE_URL         = "REPLACE_ME"
    CONFLUENCE_EMAIL            = "REPLACE_ME"
    CONFLUENCE_API_TOKEN        = "REPLACE_ME"
    GOOGLE_SERVICE_ACCOUNT_JSON = "REPLACE_ME"
    GOOGLE_OAUTH_CLIENT_ID      = "REPLACE_ME"
    GOOGLE_OAUTH_CLIENT_SECRET  = "REPLACE_ME"
    GOOGLE_OAUTH_REFRESH_TOKEN  = "REPLACE_ME"
  })
}
