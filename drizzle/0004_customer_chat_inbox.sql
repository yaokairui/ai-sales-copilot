CREATE TABLE `inbox_chats` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`filename` text,
	`name` text,
	`rows` text NOT NULL,
	`fingerprint` text NOT NULL,
	`status` text NOT NULL,
	`customer_id` text,
	`skipped_count` integer NOT NULL,
	`error` text,
	`created_at` text NOT NULL,
	`started_at` text,
	`run_token` text,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `inbox_chats_fingerprint` ON `inbox_chats` (`fingerprint`);--> statement-breakpoint
CREATE INDEX `inbox_chats_queue` ON `inbox_chats` (`status`,`created_at`);