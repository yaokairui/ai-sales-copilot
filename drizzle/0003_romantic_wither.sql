CREATE TABLE `app_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`source` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `conversations_customer_source` ON `conversations` (`customer_id`,`source`);--> statement-breakpoint
CREATE TABLE `customer_activities` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`kind` text NOT NULL,
	`body` text NOT NULL,
	`meaningful` integer NOT NULL,
	`occurred_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `customer_activities_time` ON `customer_activities` (`customer_id`,`occurred_at`,`id`);--> statement-breakpoint
CREATE TABLE `customer_external_ids` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customer_external_source_id` ON `customer_external_ids` (`source`,`external_id`);--> statement-breakpoint
CREATE INDEX `customer_external_customer` ON `customer_external_ids` (`customer_id`);--> statement-breakpoint
CREATE TABLE `customer_insights` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`purpose` text NOT NULL,
	`input_hash` text NOT NULL,
	`analysis` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customer_insights_input` ON `customer_insights` (`customer_id`,`purpose`,`input_hash`);--> statement-breakpoint
CREATE INDEX `customer_insights_recent` ON `customer_insights` (`customer_id`,`created_at`,`id`);--> statement-breakpoint
CREATE TABLE `customers` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`company` text NOT NULL,
	`phone` text NOT NULL,
	`phone_key` text,
	`email` text NOT NULL,
	`notes` text NOT NULL,
	`status` text NOT NULL,
	`source` text NOT NULL,
	`contact_refused_at` text,
	`last_message_at` text,
	`last_customer_message_at` text,
	`last_meaningful_interaction_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customers_phone_unique` ON `customers` (`phone_key`);--> statement-breakpoint
CREATE INDEX `customers_name_company` ON `customers` (`name`,`company`);--> statement-breakpoint
CREATE INDEX `customers_status_interaction` ON `customers` (`status`,`last_meaningful_interaction_at`);--> statement-breakpoint
CREATE TABLE `followup_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`insight_id` text NOT NULL,
	`source_key` text NOT NULL,
	`status` text NOT NULL,
	`title` text NOT NULL,
	`due_date` text NOT NULL,
	`priority` text NOT NULL,
	`reason` text NOT NULL,
	`suggested_message` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`insight_id`) REFERENCES `customer_insights`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `followup_tasks_source` ON `followup_tasks` (`source_key`);--> statement-breakpoint
CREATE INDEX `followup_tasks_status_due` ON `followup_tasks` (`status`,`due_date`);--> statement-breakpoint
CREATE INDEX `followup_tasks_customer` ON `followup_tasks` (`customer_id`,`status`);--> statement-breakpoint
CREATE TABLE `import_batch_items` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_id` text NOT NULL,
	`row_number` integer NOT NULL,
	`cells` text NOT NULL,
	`status` text NOT NULL,
	`error` text,
	`customer_id` text,
	`message_id` text,
	FOREIGN KEY (`batch_id`) REFERENCES `import_batches`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `import_batch_items_row` ON `import_batch_items` (`batch_id`,`row_number`);--> statement-breakpoint
CREATE TABLE `import_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`source` text NOT NULL,
	`filename` text NOT NULL,
	`file_hash` text NOT NULL,
	`original` blob NOT NULL,
	`status` text NOT NULL,
	`headers` text NOT NULL,
	`error` text,
	`visible_text` text,
	`success_count` integer DEFAULT 0 NOT NULL,
	`skipped_count` integer DEFAULT 0 NOT NULL,
	`failed_count` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`committed_at` text
);
--> statement-breakpoint
CREATE INDEX `import_batches_recent` ON `import_batches` (`created_at`);--> statement-breakpoint
CREATE INDEX `import_batches_file_hash` ON `import_batches` (`file_hash`);--> statement-breakpoint
CREATE TABLE `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`customer_id` text NOT NULL,
	`sender` text NOT NULL,
	`kind` text NOT NULL,
	`body` text NOT NULL,
	`occurred_at` text NOT NULL,
	`source` text NOT NULL,
	`external_id` text,
	`fingerprint` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `messages_fingerprint` ON `messages` (`fingerprint`);--> statement-breakpoint
CREATE UNIQUE INDEX `messages_source_external` ON `messages` (`source`,`external_id`);--> statement-breakpoint
CREATE INDEX `messages_customer_time` ON `messages` (`customer_id`,`occurred_at`,`id`);--> statement-breakpoint
CREATE INDEX `messages_conversation` ON `messages` (`conversation_id`);