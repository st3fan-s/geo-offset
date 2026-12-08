<?php
/**
 * REST-Schnittstelle für GEO Offset. Jede Anfrage ist mit dem beim Koppeln vereinbarten Geheimnis
 * signiert (HMAC-SHA256 über Zeit, Methode, Route und Body). Kein WordPress-Login nötig oder möglich.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class GEO_Offset_API {

	const NS = 'geo-offset/v1';

	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'routes' ) );
	}

	public static function routes() {
		$auth = array( __CLASS__, 'verify' );
		register_rest_route( self::NS, '/status', array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'status' ), 'permission_callback' => $auth ) );
		register_rest_route(
			self::NS,
			'/fixes/(?P<id>\d+)',
			array(
				array( 'methods' => 'PUT', 'callback' => array( __CLASS__, 'put_fix' ), 'permission_callback' => $auth ),
				array( 'methods' => 'DELETE', 'callback' => array( __CLASS__, 'delete_fix' ), 'permission_callback' => $auth ),
			)
		);
		register_rest_route( self::NS, '/drafts', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'create_draft' ), 'permission_callback' => $auth ) );
	}

	/** Signaturprüfung mit Zeitfenster und Schutz gegen Wiederholung. */
	public static function verify( WP_REST_Request $req ) {
		$c = GEO_Offset_Store::connection();
		if ( empty( $c['secret'] ) ) {
			return new WP_Error( 'geo_offset_not_connected', 'Das Plugin ist nicht mit GEO Offset gekoppelt.', array( 'status' => 401 ) );
		}
		$time = (string) $req->get_header( 'x-geooffset-time' );
		$sig  = (string) $req->get_header( 'x-geooffset-sig' );
		$site = (string) $req->get_header( 'x-geooffset-site' );
		if ( ! $time || ! $sig || (string) $c['site_id'] !== $site ) {
			return new WP_Error( 'geo_offset_auth', 'Fehlende oder falsche Kennung.', array( 'status' => 401 ) );
		}
		if ( abs( time() - (int) $time ) > 300 ) {
			return new WP_Error( 'geo_offset_clock', 'Anfrage abgelaufen (Uhrzeit des Servers prüfen).', array( 'status' => 401 ) );
		}
		$data     = $time . "\n" . $req->get_method() . "\n" . $req->get_route() . "\n" . hash( 'sha256', (string) $req->get_body() );
		$expected = hash_hmac( 'sha256', $data, $c['secret'] );
		if ( ! hash_equals( $expected, $sig ) ) {
			return new WP_Error( 'geo_offset_sig', 'Signatur ungültig.', array( 'status' => 401 ) );
		}
		$replay = 'geo_offset_sig_' . substr( $sig, 0, 32 );
		if ( get_transient( $replay ) ) {
			return new WP_Error( 'geo_offset_replay', 'Anfrage wurde bereits verarbeitet.', array( 'status' => 401 ) );
		}
		set_transient( $replay, 1, 10 * MINUTE_IN_SECONDS );
		return true;
	}

	public static function seo_plugin() {
		if ( defined( 'WPSEO_VERSION' ) ) {
			return 'Yoast SEO';
		}
		if ( defined( 'RANK_MATH_VERSION' ) ) {
			return 'Rank Math';
		}
		if ( defined( 'SEOPRESS_VERSION' ) ) {
			return 'SEOPress';
		}
		if ( defined( 'AIOSEO_VERSION' ) ) {
			return 'All in One SEO';
		}
		return null;
	}

	public static function status() {
		$fixes = array_map(
			function ( $f ) {
				return array( 'id' => $f['id'], 'state' => $f['state'], 'type' => $f['type'], 'local_off' => (bool) $f['local_off'] );
			},
			GEO_Offset_Store::all()
		);
		return array(
			'plugin_version'  => GEO_OFFSET_VERSION,
			'wp_version'      => get_bloginfo( 'version' ),
			'seo_plugin'      => self::seo_plugin(),
			'robots_physical' => file_exists( ABSPATH . 'robots.txt' ),
			'llms_physical'   => file_exists( ABSPATH . 'llms.txt' ),
			'permissions'     => GEO_Offset_Store::local()['permissions'],
			'protected_paths' => GEO_Offset_Guard::protected_paths(),
			'fixes'           => $fixes,
		);
	}

	public static function put_fix( WP_REST_Request $req ) {
		$id      = (int) $req['id'];
		$body    = $req->get_json_params();
		$type    = isset( $body['type'] ) ? sanitize_key( $body['type'] ) : '';
		$state   = isset( $body['state'] ) ? sanitize_key( $body['state'] ) : '';
		$targets = isset( $body['targets'] ) && is_array( $body['targets'] ) ? array_map( 'strval', $body['targets'] ) : array();
		$payload = isset( $body['payload'] ) && is_array( $body['payload'] ) ? $body['payload'] : array();
		if ( ! in_array( $state, array( 'staging', 'live', 'off' ), true ) ) {
			return new WP_Error( 'geo_offset_state', 'Unbekannter Zustand.', array( 'status' => 400 ) );
		}
		if ( 'off' !== $state ) {
			$ok = GEO_Offset_Guard::check( $type, $targets, $payload );
			if ( true !== $ok ) {
				return new WP_Error( 'geo_offset_refused', $ok, array( 'status' => 403 ) );
			}
			if ( 'robots' === $type && file_exists( ABSPATH . 'robots.txt' ) ) {
				return new WP_Error( 'geo_offset_robots_file', 'Auf dem Server liegt eine echte robots.txt-Datei. WordPress kann sie nicht überschreiben; bitte die Datei löschen oder den Fix an den Entwickler geben.', array( 'status' => 409 ) );
			}
		}
		GEO_Offset_Store::upsert( $id, $type, $state, $targets, $payload );
		return array( 'ok' => true, 'id' => $id, 'state' => $state );
	}

	public static function delete_fix( WP_REST_Request $req ) {
		GEO_Offset_Store::delete( (int) $req['id'] );
		return array( 'ok' => true );
	}

	/** Neue Inhalte werden nur als Entwurf angelegt, nie veröffentlicht. */
	public static function create_draft( WP_REST_Request $req ) {
		if ( empty( GEO_Offset_Store::local()['permissions']['draft'] ) ) {
			return new WP_Error( 'geo_offset_refused', 'Entwürfe sind im Plugin deaktiviert.', array( 'status' => 403 ) );
		}
		$b    = $req->get_json_params();
		$type = isset( $b['post_type'] ) && 'post' === $b['post_type'] ? 'post' : 'page';
		$id   = wp_insert_post(
			array(
				'post_title'   => sanitize_text_field( $b['title'] ?? '' ),
				'post_content' => wp_kses_post( $b['content'] ?? '' ),
				'post_name'    => sanitize_title( $b['slug'] ?? '' ),
				'post_status'  => 'draft',
				'post_type'    => $type,
				'meta_input'   => array( '_geo_offset_draft' => 1 ),
			),
			true
		);
		if ( is_wp_error( $id ) ) {
			return $id;
		}
		return array( 'post_id' => $id, 'edit_url' => admin_url( 'post.php?post=' . $id . '&action=edit' ) );
	}
}
