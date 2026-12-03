-- Old observations are recomputable and lack the endpoint/prompt namespace.
DROP TABLE `vision_cache`;
--> statement-breakpoint
CREATE TABLE `vision_cache` (
	`content_hash` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`namespace` text NOT NULL,
	`observation` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`content_hash`, `provider`, `model`, `namespace`),
	FOREIGN KEY (`content_hash`) REFERENCES `assets`(`content_hash`) ON UPDATE no action ON DELETE cascade
);
