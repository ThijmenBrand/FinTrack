CREATE TABLE `wrapped_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`year` integer NOT NULL,
	`payload_version` integer NOT NULL,
	`payload` text NOT NULL,
	`fingerprint` text NOT NULL,
	`generated_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_wrapped_snapshots_user_year` ON `wrapped_snapshots` (`user_id`,`year`);