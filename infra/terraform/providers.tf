provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project      = "ai-employee"
      Environment  = var.environment
      ManagedBy    = "terraform"
      RegionIntent = "ap-southeast-2"
    }
  }
}
