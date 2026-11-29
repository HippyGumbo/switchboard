CREATE TABLE `jira_cache` (
	`key` text PRIMARY KEY NOT NULL,
	`issue` text,
	`failure` text,
	`last_success_at` text,
	`last_attempt_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `pull_requests` (
	`repo` text NOT NULL,
	`number` integer NOT NULL,
	`title` text NOT NULL,
	`url` text NOT NULL,
	`author` text NOT NULL,
	`is_draft` integer NOT NULL,
	`state` text NOT NULL,
	`base_ref` text NOT NULL,
	`head_ref` text NOT NULL,
	`head_sha` text NOT NULL,
	`role` text NOT NULL,
	`review_requested` integer NOT NULL,
	`ci_state` text NOT NULL,
	`stack_index` integer,
	`stack_size` integer,
	`last_activity_at` text NOT NULL,
	`closed_at` text,
	`jira_key` text,
	`latest_changes_requested_id` text,
	PRIMARY KEY(`repo`, `number`)
);
