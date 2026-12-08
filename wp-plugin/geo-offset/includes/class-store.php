<?php
/**
 * Speichert jeden Fix als eigenen Datensatz. Nichts an Theme, Beiträgen oder Dateien wird verändert:
 * Ein Fix ist aktiv, solange sein Datensatz auf "live" steht. Rollback = Zustand "off".
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class GEO_Offset_Store {

	const DB_VERSION = '1';
	const OPT_CONN   = 'geo_offset_connection';
	const OPT_LOCAL  = 'geo_offset_local';

	public static function table() {
		global $wpdb;
		return $wpdb->prefix . 'geo_offset_fixes';
	}

	public static function install() {
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		$charset = $wpdb->get_charset_collate();
		$table   = self::table();
		dbDelta(
			"CREATE TABLE {$table} (
				id BIGINT UNSIGNED NOT NULL,
				type VARCHAR(20) NOT NULL,
				state VARCHAR(10) NOT NULL DEFAULT 'staging',
				targets LONGTEXT NOT NULL,
				payload LONGTEXT NOT NULL,
				local_off TINYINT(1) NOT NULL DEFAULT 0,
				updated_at DATETIME NOT NULL,
				PRIMARY KEY  (id),
				KEY state (state)
			) {$charset};"
		);
		update_option( 'geo_offset_db_version', self::DB_VERSION, false );
	}

	public static function maybe_upgrade() {
		if ( get_option( 'geo_offset_db_version' ) !== self::DB_VERSION ) {
			self::install();
		}
	}

	/** Verbindungsdaten: server, site_id, secret, preview_token, permissions. */
	public static function connection() {
		$c = get_option( self::OPT_CONN, array() );
		return is_array( $c ) ? $c : array();
	}

	public static function is_connected() {
		$c = self::connection();
		return ! empty( $c['secret'] ) && ! empty( $c['site_id'] );
	}

	public static function save_connection( array $c ) {
		update_option( self::OPT_CONN, $c, false );
	}

	/** Lokale Einstellungen des Website-Betreibers (Berechtigungen, geschützte Pfade). */
	public static function local() {
		$defaults = array(
			'permissions' => array(
				'jsonld'   => true,
				'robots'   => true,
				'llms_txt' => true,
				'meta'     => true,
				'redirect' => true,
				'alt_text' => true,
				'faq'      => true,
				'draft'    => true,
			),
			'protected'   => "/buchung\n/booking\n/preise\n/prices\n/checkout\n/warenkorb\n/cart\n/kasse\n/my-account\n/mein-konto",
		);
		$l = get_option( self::OPT_LOCAL, array() );
		$l = is_array( $l ) ? $l : array();
		$l['permissions'] = array_merge( $defaults['permissions'], isset( $l['permissions'] ) && is_array( $l['permissions'] ) ? $l['permissions'] : array() );
		if ( ! isset( $l['protected'] ) ) {
			$l['protected'] = $defaults['protected'];
		}
		return $l;
	}

	public static function save_local( array $l ) {
		update_option( self::OPT_LOCAL, $l, false );
	}

	public static function upsert( $id, $type, $state, array $targets, array $payload ) {
		global $wpdb;
		$wpdb->replace(
			self::table(),
			array(
				'id'         => (int) $id,
				'type'       => $type,
				'state'      => $state,
				'targets'    => wp_json_encode( array_values( $targets ) ),
				'payload'    => wp_json_encode( $payload ),
				'local_off'  => (int) self::get_local_off( $id ),
				'updated_at' => current_time( 'mysql', true ),
			),
			array( '%d', '%s', '%s', '%s', '%s', '%d', '%s' )
		);
		self::flush_cache();
	}

	private static function get_local_off( $id ) {
		global $wpdb;
		return (int) $wpdb->get_var( $wpdb->prepare( 'SELECT local_off FROM ' . self::table() . ' WHERE id = %d', $id ) );
	}

	public static function set_local_off( $id, $off ) {
		global $wpdb;
		$wpdb->update( self::table(), array( 'local_off' => $off ? 1 : 0 ), array( 'id' => (int) $id ), array( '%d' ), array( '%d' ) );
		self::flush_cache();
	}

	public static function delete( $id ) {
		global $wpdb;
		$wpdb->delete( self::table(), array( 'id' => (int) $id ), array( '%d' ) );
		self::flush_cache();
	}

	public static function all() {
		global $wpdb;
		$rows = $wpdb->get_results( 'SELECT * FROM ' . self::table() . ' ORDER BY id DESC', ARRAY_A );
		return array_map( array( __CLASS__, 'hydrate' ), $rows ? $rows : array() );
	}

	private static function hydrate( $r ) {
		$r['targets'] = json_decode( $r['targets'], true ) ?: array();
		$r['payload'] = json_decode( $r['payload'], true ) ?: array();
		$r['id']      = (int) $r['id'];
		return $r;
	}

	private static $active = null;

	/** Aktive Fixes für diese Anfrage: "live", plus "staging" im Vorschau-Modus. Lokal abgeschaltete nie. */
	public static function active( $include_staging = false ) {
		$key = $include_staging ? 'preview' : 'live';
		if ( null === self::$active ) {
			self::$active = array();
		}
		if ( ! isset( self::$active[ $key ] ) ) {
			$cached = wp_cache_get( 'geo_offset_active_' . $key, 'geo_offset' );
			if ( false === $cached ) {
				global $wpdb;
				$states = $include_staging ? "('live','staging')" : "('live')";
				$rows   = $wpdb->get_results( 'SELECT * FROM ' . self::table() . " WHERE state IN {$states} AND local_off = 0 ORDER BY id ASC", ARRAY_A );
				$cached = array_map( array( __CLASS__, 'hydrate' ), $rows ? $rows : array() );
				wp_cache_set( 'geo_offset_active_' . $key, $cached, 'geo_offset', 300 );
			}
			$perms                = self::local()['permissions'];
			self::$active[ $key ] = array_values(
				array_filter(
					$cached,
					function ( $f ) use ( $perms ) {
						return ! empty( $perms[ $f['type'] ] );
					}
				)
			);
		}
		return self::$active[ $key ];
	}

	public static function flush_cache() {
		self::$active = null;
		wp_cache_delete( 'geo_offset_active_live', 'geo_offset' );
		wp_cache_delete( 'geo_offset_active_preview', 'geo_offset' );
		// Gängige Seiten-Caches leeren, damit Änderungen sofort sichtbar sind.
		if ( function_exists( 'wp_cache_clear_cache' ) ) {
			wp_cache_clear_cache();
		}
		if ( function_exists( 'rocket_clean_domain' ) ) {
			rocket_clean_domain();
		}
		if ( function_exists( 'w3tc_flush_all' ) ) {
			w3tc_flush_all();
		}
		do_action( 'litespeed_purge_all' );
		do_action( 'geo_offset_flushed' );
	}
}
