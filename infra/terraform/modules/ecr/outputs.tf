output "repository_urls" {
  description = "Map of service key → ECR repository URL (no tag)."
  value = {
    for key, repo in aws_ecr_repository.apps : key => repo.repository_url
  }
}

output "repository_arns" {
  value = {
    for key, repo in aws_ecr_repository.apps : key => repo.arn
  }
}

output "repository_names" {
  value = {
    for key, repo in aws_ecr_repository.apps : key => repo.name
  }
}
