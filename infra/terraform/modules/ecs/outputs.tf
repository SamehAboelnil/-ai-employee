output "cluster_name" {
  value = aws_ecs_cluster.this.name
}

output "cluster_arn" {
  value = aws_ecs_cluster.this.arn
}

output "alb_dns_name" {
  value = aws_lb.this.dns_name
}

output "alb_arn" {
  value = aws_lb.this.arn
}

output "alb_https_enabled" {
  description = "True when acm_certificate_arn is set and HTTPS :443 listener is attached."
  value       = local.https_enabled
}

output "alb_https_listener_arn" {
  description = "HTTPS listener ARN when enabled; null otherwise."
  value       = local.https_enabled ? aws_lb_listener.https[0].arn : null
}

output "api_service_name" {
  value = aws_ecs_service.api.name
}

output "worker_service_name" {
  value = aws_ecs_service.worker.name
}

output "portal_service_name" {
  value = aws_ecs_service.portal.name
}
