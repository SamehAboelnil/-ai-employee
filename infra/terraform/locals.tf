locals {
  common_tags = {
    Project     = "ai-employee"
    Environment = var.environment
    Stack       = "foundation"
  }

  name = "${var.name_prefix}-${var.environment}"

  # Secrets Manager path prefixes — keep aligned with
  # packages/foundation-trust SECRETS_MANAGER_PREFIXES.
  secrets_shared_prefix = "ai-employee/shared"
}
