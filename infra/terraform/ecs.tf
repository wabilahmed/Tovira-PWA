# One small Graviton (ARM64) Fargate task behind a public ALB. Tasks run in the
# PUBLIC subnets with a public IP so their outbound (Groq/Stripe/Bedrock) uses the
# IGW — no NAT Gateway. A persistent task keeps a healthy DB connection pool, so
# no RDS Proxy is needed.

resource "aws_ecs_cluster" "main" {
  name = "tovira-${var.env}"
  setting {
    name  = "containerInsights"
    value = "disabled" # avoid the extra CloudWatch cost early
  }
}

resource "aws_cloudwatch_log_group" "api" {
  name              = "/tovira/${var.env}/api"
  retention_in_days = 30
}

resource "aws_ecs_task_definition" "api" {
  family                   = "tovira-${var.env}-api"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.api_cpu
  memory                   = var.api_memory
  execution_role_arn       = aws_iam_role.task_execution.arn
  task_role_arn            = aws_iam_role.task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64" # Graviton — ~20% cheaper, same work
  }

  container_definitions = jsonencode([{
    name         = "api"
    image        = var.api_image
    essential    = true
    portMappings = [{ containerPort = 3001, protocol = "tcp" }]
    environment = [
      { name = "NODE_ENV", value = "production" },
      { name = "PORT", value = "3001" },
      { name = "AUTH_STORE", value = "postgres" },
      { name = "MODEL_PROVIDER", value = "anthropic" },
      # [P102 · owner, Prompt 97, 23 Dec] Extraction runs on Claude Sonnet 5.6 at effort medium (certified in CI on
      # this exact pair). Keep the two lines together: without EFFORT_EXTRACT the app would send "low", which was
      # never tested. Roll back by removing both lines (extraction returns to Sonnet 5).
      { name = "MODEL_EXTRACT", value = "claude-sonnet-5-6" },
      { name = "EFFORT_EXTRACT", value = "medium" },
      { name = "MODEL_AUX", value = "claude-haiku-5-5" },
      # [P23-B4] Windowed extraction for long imported chats (validated in config.ts: 1/0/true/false).
      # Owner turned it on 2026-10-19 after the read-only kept-promise check came back zero.
      { name = "EXTRACT_WINDOWED", value = "1" },
      { name = "TRANSCRIBER", value = "groq" },
      # Real embeddings (STAGING-EMBEDDER): recall + semantic search need a live
      # embedder — a stub returns nothing and assertDeployReady refuses to boot a
      # real-AI + stub-embedder config. Bedrock now runs in eu-north-1 (Stockholm), so
      # embeddings stay in-region — no cross-region hop, and client text is processed
      # in the same region as the rest of the data (data-residency). Model access is
      # auto-enabled on first invoke. bedrock_region defaults to the app region.
      { name = "EMBEDDER", value = "bedrock" },
      { name = "BEDROCK_REGION", value = var.bedrock_region },
      { name = "EMBED_MODEL", value = "amazon.titan-embed-text-v2:0" },
      # 512 dims (see migration 0038): half the storage/index RAM of 1024 on a
      # t4g.small, negligible quality loss. MUST match the notes.embedding column.
      { name = "EMBED_DIM", value = "512" },
      { name = "PUSH_SENDER", value = "webpush" },
      { name = "S3_MEDIA_BUCKET", value = aws_s3_bucket.media.bucket },
      # [STORAGE-S3] Durable media in S3, not ephemeral container disk. STORAGE_BACKEND selects the S3
      # adapter; the app fails loud at boot if this is unset in a deployed env (assertDeployReady).
      { name = "STORAGE_BACKEND", value = "s3" },
      { name = "S3_REGION", value = var.region },
      # [P72-1 · owner] WhatsApp: nothing switches on until the owner says so. MODE picks the test or real number;
      # INGEST_ENABLED=false keeps the webhook to Meta's verify check only; only the allowlist sees it in Settings.
      { name = "WHATSAPP_MODE", value = "test" },
      { name = "WHATSAPP_INGEST_ENABLED", value = "true" },
      { name = "WHATSAPP_ALLOWED_EMAILS", value = "wabil@tovira.io" },
      { name = "WHATSAPP_TEST_DISPLAY_NUMBER", value = "+15556347941" },
      { name = "WHATSAPP_REAL_DISPLAY_NUMBER", value = "+971527949661" },
      # [P100 · owner, Prompt 94; switched on 16 Dec] Connect WhatsApp (Meta's official route). ON for the owner's
      # account only. Before anyone else is added: the Privacy section 11 email to users (BLOCKERS [P100]).
      { name = "WA_CONNECT_ENABLED", value = "true" },
      { name = "WA_CONNECT_ALLOWED_EMAILS", value = "wabil@tovira.io" },
      { name = "WA_CONNECT_QUIET_MINUTES", value = "30" },
    ]
    secrets = [
      { name = "DATABASE_URL", valueFrom = "${aws_secretsmanager_secret.app.arn}:DATABASE_URL::" },
      { name = "APP_DATABASE_URL", valueFrom = "${aws_secretsmanager_secret.app.arn}:APP_DATABASE_URL::" },
      { name = "GROQ_API_KEY", valueFrom = "${aws_secretsmanager_secret.app.arn}:GROQ_API_KEY::" },
      { name = "STRIPE_SECRET_KEY", valueFrom = "${aws_secretsmanager_secret.app.arn}:STRIPE_SECRET_KEY::" },
      { name = "STRIPE_WEBHOOK_SECRET", valueFrom = "${aws_secretsmanager_secret.app.arn}:STRIPE_WEBHOOK_SECRET::" },
      { name = "STRIPE_PRICE_ID", valueFrom = "${aws_secretsmanager_secret.app.arn}:STRIPE_PRICE_ID::" },
      { name = "VAPID_PUBLIC_KEY", valueFrom = "${aws_secretsmanager_secret.app.arn}:VAPID_PUBLIC_KEY::" },
      { name = "VAPID_PRIVATE_KEY", valueFrom = "${aws_secretsmanager_secret.app.arn}:VAPID_PRIVATE_KEY::" },
      # MODEL_PROVIDER=anthropic above — the key must be present or the API fails
      # assertDeployReady() on boot.
      { name = "ANTHROPIC_API_KEY", valueFrom = "${aws_secretsmanager_secret.app.arn}:ANTHROPIC_API_KEY::" },
      { name = "STRIPE_ANNUAL_PRICE_ID", valueFrom = "${aws_secretsmanager_secret.app.arn}:STRIPE_ANNUAL_PRICE_ID::" },
      # [P96 · owner, Prompt 91] "Choose your messages": the base and the unit price, monthly and yearly. The owner put
      # the four ids in the secret on 30 Nov; a key that is missing there stops the task from starting, so run the
      # plan first. STRIPE_PRICE_ID and STRIPE_ANNUAL_PRICE_ID above are no longer read by the app.
      { name = "STRIPE_MONTHLY_BASE_PRICE_ID", valueFrom = "${aws_secretsmanager_secret.app.arn}:STRIPE_MONTHLY_BASE_PRICE_ID::" },
      { name = "STRIPE_MONTHLY_UNIT_PRICE_ID", valueFrom = "${aws_secretsmanager_secret.app.arn}:STRIPE_MONTHLY_UNIT_PRICE_ID::" },
      { name = "STRIPE_YEARLY_BASE_PRICE_ID", valueFrom = "${aws_secretsmanager_secret.app.arn}:STRIPE_YEARLY_BASE_PRICE_ID::" },
      { name = "STRIPE_YEARLY_UNIT_PRICE_ID", valueFrom = "${aws_secretsmanager_secret.app.arn}:STRIPE_YEARLY_UNIT_PRICE_ID::" },
      { name = "APP_BASE_URL", valueFrom = "${aws_secretsmanager_secret.app.arn}:APP_BASE_URL::" },
      { name = "EMAIL_SENDER", valueFrom = "${aws_secretsmanager_secret.app.arn}:EMAIL_SENDER::" },
      { name = "EMAIL_FROM", valueFrom = "${aws_secretsmanager_secret.app.arn}:EMAIL_FROM::" },
      { name = "SES_REGION", valueFrom = "${aws_secretsmanager_secret.app.arn}:SES_REGION::" },
      { name = "RESEND_API_KEY", valueFrom = "${aws_secretsmanager_secret.app.arn}:RESEND_API_KEY::" },
      # [OPS-VISIBILITY] Gates every /ops/* route + the identifying /health body. Unset → ops surface is
      # DARK (all 403, /health liveness-only) and boot warns + /health reports opsConfigured:false.
      # TRAP: the OPS_TOKEN key must EXIST in the secret BEFORE this ref is applied, or the task fails to
      # start and the deploy rolls back. Order: key into the secret → terraform apply → deploy.
      { name = "OPS_TOKEN", valueFrom = "${aws_secretsmanager_secret.app.arn}:OPS_TOKEN::" },
      # [P45] Admin console. ADMIN_EMAILS: comma-separated addresses allowed an admin account (create-admin refuses
      # any other). EXPLEE_API_KEY: the hot-leads pull (unset or placeholder: the job logs and does nothing).
      # Same TRAP as OPS_TOKEN: both keys must EXIST in the secret before this is applied.
      { name = "ADMIN_EMAILS", valueFrom = "${aws_secretsmanager_secret.app.arn}:ADMIN_EMAILS::" },
      { name = "EXPLEE_API_KEY", valueFrom = "${aws_secretsmanager_secret.app.arn}:EXPLEE_API_KEY::" },
      # [P46-6c.1] The dedicated key that seals admin 2FA secrets (never OPS_TOKEN). Unset: admin sign-in refuses.
      # Same TRAP: the key must EXIST in the secret before this is applied.
      { name = "ADMIN_TOTP_KEY", valueFrom = "${aws_secretsmanager_secret.app.arn}:ADMIN_TOTP_KEY::" },
      # [P72-1 · owner] WhatsApp (Meta Cloud API). The owner added all seven keys to the secret before this mapping.
      { name = "WHATSAPP_ACCESS_TOKEN", valueFrom = "${aws_secretsmanager_secret.app.arn}:WHATSAPP_ACCESS_TOKEN::" },
      { name = "WHATSAPP_APP_SECRET", valueFrom = "${aws_secretsmanager_secret.app.arn}:WHATSAPP_APP_SECRET::" },
      { name = "WHATSAPP_VERIFY_TOKEN", valueFrom = "${aws_secretsmanager_secret.app.arn}:WHATSAPP_VERIFY_TOKEN::" },
      { name = "WHATSAPP_TEST_NUMBER_ID", valueFrom = "${aws_secretsmanager_secret.app.arn}:WHATSAPP_TEST_NUMBER_ID::" },
      { name = "WHATSAPP_TEST_BUSINESS_ID", valueFrom = "${aws_secretsmanager_secret.app.arn}:WHATSAPP_TEST_BUSINESS_ID::" },
      { name = "WHATSAPP_REAL_NUMBER_ID", valueFrom = "${aws_secretsmanager_secret.app.arn}:WHATSAPP_REAL_NUMBER_ID::" },
      { name = "WHATSAPP_REAL_BUSINESS_ID", valueFrom = "${aws_secretsmanager_secret.app.arn}:WHATSAPP_REAL_BUSINESS_ID::" },
      # [P100 · owner, Prompt 94] Connect WhatsApp. Same TRAP: all five keys must EXIST in the secret (empty is fine)
      # before this is applied. The app id and configuration id are not secret but live beside the others.
      { name = "WA_CONNECT_APP_ID", valueFrom = "${aws_secretsmanager_secret.app.arn}:WA_CONNECT_APP_ID::" },
      { name = "WA_CONNECT_CONFIG_ID", valueFrom = "${aws_secretsmanager_secret.app.arn}:WA_CONNECT_CONFIG_ID::" },
      { name = "WA_CONNECT_APP_SECRET", valueFrom = "${aws_secretsmanager_secret.app.arn}:WA_CONNECT_APP_SECRET::" },
      { name = "WA_CONNECT_VERIFY_TOKEN", valueFrom = "${aws_secretsmanager_secret.app.arn}:WA_CONNECT_VERIFY_TOKEN::" },
      { name = "WA_CONNECT_TOKEN_KEY", valueFrom = "${aws_secretsmanager_secret.app.arn}:WA_CONNECT_TOKEN_KEY::" },
    ]
    healthCheck = {
      command     = ["CMD-SHELL", "node -e \"require('http').get('http://localhost:3001/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))\""]
      interval    = 30
      timeout     = 5
      retries     = 3
      startPeriod = 30
    }
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.api.name
        "awslogs-region"        = var.region
        "awslogs-stream-prefix" = "api"
      }
    }
  }])
}

resource "aws_lb" "api" {
  name               = "tovira-${var.env}"
  load_balancer_type = "application"
  security_groups    = [aws_security_group.alb.id]
  subnets            = aws_subnet.public[*].id
}

resource "aws_lb_target_group" "api" {
  name        = "tovira-${var.env}-api"
  port        = 3001
  protocol    = "HTTP"
  vpc_id      = aws_vpc.main.id
  target_type = "ip"
  health_check {
    path                = "/health"
    matcher             = "200"
    interval            = 30
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}

# HTTP listener. In production, add ACM + a 443 listener (or front with CloudFront
# for TLS) — see README. Kept as HTTP here so the stack applies without a domain.
resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.api.arn
  port              = 80
  protocol          = "HTTP"
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.api.arn
  }
}

resource "aws_ecs_service" "api" {
  name            = "tovira-${var.env}-api"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.api.arn
  desired_count   = 1 # starting point; autoscaling.tf scales this out on load
  launch_type     = "FARGATE"

  # Give a new task time to run migrations + boot before the ALB judges its health.
  health_check_grace_period_seconds = 60

  # Zero-downtime: ECS defaults (min 100% / max 200%) start a new task before
  # draining the old; the circuit breaker rolls back a deploy that never goes
  # healthy instead of leaving it half-shipped.
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets          = aws_subnet.public[*].id
    security_groups  = [aws_security_group.api.id]
    assign_public_ip = true # outbound via IGW — no NAT Gateway
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.api.arn
    container_name   = "api"
    container_port   = 3001
  }

  depends_on = [aws_lb_listener.http]

  lifecycle {
    # CI updates the image/task def out of band; autoscaling owns desired_count.
    ignore_changes = [task_definition, desired_count]
  }
}
