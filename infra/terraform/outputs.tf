output "aws_region" {
  value = var.aws_region
}

output "vpc_id" {
  value = module.network.vpc_id
}

output "public_subnet_ids" {
  value = module.network.public_subnet_ids
}

output "private_subnet_ids" {
  value = module.network.private_subnet_ids
}

output "rds_endpoint" {
  value = module.rds.db_endpoint
}

output "s3_bucket_id" {
  value = module.s3.bucket_id
}

output "secrets_database_url_name" {
  value = module.secrets.database_url_secret_name
}

output "secrets_app_shared_name" {
  value = module.secrets.app_shared_secret_name
}

output "ecs_cluster_name" {
  value = module.ecs.cluster_name
}

output "alb_dns_name" {
  value = module.ecs.alb_dns_name
}

output "alb_https_enabled" {
  description = "True when acm_certificate_arn is set (HTTPS :443 listener attached)."
  value       = module.ecs.alb_https_enabled
}

output "alb_base_url" {
  description = "Suggested public base URL (https when ACM attached, else http). Prefer custom DNS + HTTPS for PUBLIC_WEBHOOK_BASE_URL."
  value       = "${module.ecs.alb_https_enabled ? "https" : "http"}://${module.ecs.alb_dns_name}"
}

output "ecs_service_names" {
  value = {
    api    = module.ecs.api_service_name
    worker = module.ecs.worker_service_name
    portal = module.ecs.portal_service_name
  }
}

output "pgvector_note" {
  value = "After RDS is up, run: CREATE EXTENSION IF NOT EXISTS vector;"
}

output "ecr_repository_urls" {
  description = "ECR repos for api / worker / portal (push targets)."
  value       = module.ecr.repository_urls
}

output "container_images" {
  description = "Resolved ECS task image URIs (after optional overrides)."
  value = {
    api    = local.api_image
    worker = local.worker_image
    portal = local.portal_image
  }
}
