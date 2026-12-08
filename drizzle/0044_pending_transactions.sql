CREATE TABLE `pending_transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`account_id` text NOT NULL,
	`link_id` text NOT NULL,
	`external_id` text NOT NULL,
	`date` text NOT NULL,
	`name` text,
	`description` text NOT NULL,
	`amount` real NOT NULL,
	`counterparty_iban` text,
	`first_seen_at` text NOT NULL,
	`last_seen_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`link_id`) REFERENCES `bank_account_links`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_pending_tx_account_external` ON `pending_transactions` (`account_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `idx_pending_tx_user_date` ON `pending_transactions` (`user_id`,`date`);--> statement-breakpoint
CREATE INDEX `idx_pending_tx_link` ON `pending_transactions` (`link_id`);