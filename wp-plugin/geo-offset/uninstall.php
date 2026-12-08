<?php
/** Entfernt beim Löschen des Plugins alle Daten. Live-Änderungen verschwinden damit sofort. */
if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}
global $wpdb;
$wpdb->query( 'DROP TABLE IF EXISTS ' . $wpdb->prefix . 'geo_offset_fixes' ); // phpcs:ignore
delete_option( 'geo_offset_connection' );
delete_option( 'geo_offset_local' );
delete_option( 'geo_offset_db_version' );
