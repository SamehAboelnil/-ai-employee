output "database_url_secret_arn" {
  value = aws_secretsmanager_secret.database_url.arn
}

output "app_shared_secret_arn" {
  value = aws_secretsmanager_secret.app_shared.arn
}

output "database_url_secret_name" {
  value = aws_secretsmanager_secret.database_url.name
}

output "app_shared_secret_name" {
  value = aws_secretsmanager_secret.app_shared.name
}
