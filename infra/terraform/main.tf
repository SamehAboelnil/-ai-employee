data "aws_caller_identity" "current" {}

module "network" {
  source = "./modules/network"

  name               = local.name
  vpc_cidr           = var.vpc_cidr
  az_count           = var.az_count
  enable_nat_gateway = var.enable_nat_gateway
  tags               = local.common_tags
}

module "security_groups" {
  source = "./modules/security_groups"

  name   = local.name
  vpc_id = module.network.vpc_id
  tags   = local.common_tags
}

module "rds" {
  source = "./modules/rds"

  name                 = local.name
  private_subnet_ids   = module.network.private_subnet_ids
  security_group_id    = module.security_groups.rds_security_group_id
  instance_class       = var.db_instance_class
  allocated_storage_gb = var.db_allocated_storage_gb
  db_name              = var.db_name
  username             = var.db_username
  multi_az             = var.db_multi_az
  deletion_protection  = false
  tags                 = local.common_tags
}

module "s3" {
  source = "./modules/s3"

  # Global bucket names: include account id for uniqueness.
  bucket_name = "${local.name}-data-${data.aws_caller_identity.current.account_id}"
  tags        = local.common_tags
}

module "secrets" {
  source = "./modules/secrets"

  name          = local.name
  shared_prefix = local.secrets_shared_prefix
  database_url  = module.rds.database_url
  tags          = local.common_tags
}

module "ecr" {
  source = "./modules/ecr"

  force_delete = true
  tags         = local.common_tags
}

module "iam" {
  source = "./modules/iam"

  name                    = local.name
  aws_region              = var.aws_region
  aws_account_id          = data.aws_caller_identity.current.account_id
  s3_bucket_arn           = module.s3.bucket_arn
  database_url_secret_arn = module.secrets.database_url_secret_arn
  app_shared_secret_arn   = module.secrets.app_shared_secret_arn
  bedrock_chat_model_id   = var.bedrock_chat_model_id
  bedrock_embed_model_id  = var.bedrock_embed_model_id
  tags                    = local.common_tags
}

locals {
  # Default task images are the staging ECR repos created by module.ecr.
  # Override via container_image_* only when pinning a digest/tag explicitly.
  # ECS will fail to pull until images are pushed — see docs/staging-deploy.md.
  api_image    = coalesce(var.container_image_api, "${module.ecr.repository_urls["api"]}:${var.container_image_tag}")
  worker_image = coalesce(var.container_image_worker, "${module.ecr.repository_urls["worker"]}:${var.container_image_tag}")
  portal_image = coalesce(var.container_image_portal, "${module.ecr.repository_urls["portal"]}:${var.container_image_tag}")
}

module "ecs" {
  source = "./modules/ecs"

  name                     = local.name
  aws_region               = var.aws_region
  vpc_id                   = module.network.vpc_id
  public_subnet_ids        = module.network.public_subnet_ids
  private_subnet_ids       = module.network.private_subnet_ids
  alb_security_group_id    = module.security_groups.alb_security_group_id
  api_security_group_id    = module.security_groups.ecs_api_security_group_id
  worker_security_group_id = module.security_groups.ecs_worker_security_group_id
  portal_security_group_id = module.security_groups.ecs_portal_security_group_id
  execution_role_arn       = module.iam.execution_role_arn
  task_role_arn            = module.iam.task_role_arn
  database_url_secret_arn  = module.secrets.database_url_secret_arn
  s3_bucket_id             = module.s3.bucket_id
  api_image                = local.api_image
  worker_image             = local.worker_image
  portal_image             = local.portal_image
  api_cpu                  = var.api_cpu
  api_memory               = var.api_memory
  worker_cpu               = var.worker_cpu
  worker_memory            = var.worker_memory
  portal_cpu               = var.portal_cpu
  portal_memory            = var.portal_memory
  api_desired_count        = var.api_desired_count
  worker_desired_count     = var.worker_desired_count
  portal_desired_count     = var.portal_desired_count
  acm_certificate_arn      = var.acm_certificate_arn
  bedrock_chat_model_id    = var.bedrock_chat_model_id
  bedrock_embed_model_id   = var.bedrock_embed_model_id
  tags                     = local.common_tags
}
