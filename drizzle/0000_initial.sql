CREATE TABLE `ai_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`generation_id` text,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`task` text NOT NULL,
	`input_tokens` integer,
	`cached_input_tokens` integer,
	`output_tokens` integer,
	`estimated_cost_usd` real,
	`status` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ai_usage_generation` ON `ai_usage` (`generation_id`);--> statement-breakpoint
CREATE INDEX `ai_usage_recent` ON `ai_usage` (`created_at`);--> statement-breakpoint
CREATE TABLE `assets` (
	`id` text PRIMARY KEY NOT NULL,
	`original_name` text NOT NULL,
	`storage_key` text NOT NULL,
	`content_hash` text NOT NULL,
	`mime_type` text NOT NULL,
	`size` integer NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `assets_storage_key_unique` ON `assets` (`storage_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `assets_content_hash_unique` ON `assets` (`content_hash`);--> statement-breakpoint
CREATE TABLE `generation_assets` (
	`generation_id` text NOT NULL,
	`asset_id` text NOT NULL,
	`sort_order` integer NOT NULL,
	PRIMARY KEY(`generation_id`, `asset_id`),
	FOREIGN KEY (`generation_id`) REFERENCES `generations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`asset_id`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `generation_assets_order` ON `generation_assets` (`generation_id`,`sort_order`);--> statement-breakpoint
CREATE INDEX `generation_assets_asset` ON `generation_assets` (`asset_id`);--> statement-breakpoint
CREATE TABLE `generation_variants` (
	`id` text PRIMARY KEY NOT NULL,
	`generation_id` text NOT NULL,
	`variant_type` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`hashtags` text NOT NULL,
	`call_to_action` text NOT NULL,
	`style_notes` text NOT NULL,
	`compliance_notes` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`generation_id`) REFERENCES `generations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `generation_variants_type` ON `generation_variants` (`generation_id`,`variant_type`);--> statement-breakpoint
CREATE TABLE `generations` (
	`id` text PRIMARY KEY NOT NULL,
	`platform` text NOT NULL,
	`tone` text NOT NULL,
	`description` text NOT NULL,
	`audience` text NOT NULL,
	`extra_requirements` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `generations_recent` ON `generations` (`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `generations_platform_recent` ON `generations` (`platform`,`created_at`,`id`);--> statement-breakpoint
CREATE TABLE `vision_cache` (
	`content_hash` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`observation` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`content_hash`, `provider`, `model`),
	FOREIGN KEY (`content_hash`) REFERENCES `assets`(`content_hash`) ON UPDATE no action ON DELETE cascade
);
