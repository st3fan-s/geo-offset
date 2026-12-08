<?php
/**
 * Schutzregeln: welche Fixes überhaupt angenommen werden. Preise und Buchungsseiten sind tabu.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class GEO_Offset_Guard {

	const TYPES = array( 'jsonld', 'robots', 'llms_txt', 'meta', 'redirect', 'alt_text', 'faq', 'draft' );

	public static function normalize_path( $path ) {
		$path = '/' . ltrim( (string) wp_parse_url( $path, PHP_URL_PATH ), '/' );
		$home = (string) wp_parse_url( home_url( '/' ), PHP_URL_PATH );
		if ( $home && '/' !== $home && 0 === strpos( $path, rtrim( $home, '/' ) . '/' ) ) {
			$path = substr( $path, strlen( rtrim( $home, '/' ) ) );
		}
		$path = strtolower( $path );
		return '/' === $path ? '/' : rtrim( $path, '/' );
	}

	public static function protected_paths() {
		$list = array_filter( array_map( 'trim', explode( "\n", (string) GEO_Offset_Store::local()['protected'] ) ) );
		// WooCommerce-Seiten automatisch schützen.
		if ( function_exists( 'wc_get_page_id' ) ) {
			foreach ( array( 'cart', 'checkout', 'myaccount' ) as $p ) {
				$id = wc_get_page_id( $p );
				if ( $id > 0 ) {
					$list[] = self::normalize_path( get_permalink( $id ) );
				}
			}
		}
		return array_values( array_unique( array_map( array( __CLASS__, 'normalize_path' ), $list ) ) );
	}

	public static function is_protected( $path ) {
		$p = self::normalize_path( $path );
		foreach ( self::protected_paths() as $prot ) {
			if ( '/' !== $prot && ( $p === $prot || 0 === strpos( $p, $prot . '/' ) ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Prüft einen eingehenden Fix. Gibt true oder eine Fehlermeldung zurück.
	 */
	public static function check( $type, array $targets, array $payload ) {
		if ( ! in_array( $type, self::TYPES, true ) ) {
			return 'Unbekannter Fix-Typ.';
		}
		$perms = GEO_Offset_Store::local()['permissions'];
		if ( empty( $perms[ $type ] ) ) {
			return 'Dieser Fix-Typ ist auf dieser Website im Plugin deaktiviert.';
		}
		$paths = $targets;
		if ( 'faq' === $type && ! empty( $payload['path'] ) ) {
			$paths[] = $payload['path'];
		}
		if ( in_array( $type, array( 'meta', 'redirect' ), true ) && ! empty( $payload['items'] ) ) {
			foreach ( (array) $payload['items'] as $it ) {
				$paths[] = isset( $it['path'] ) ? $it['path'] : ( isset( $it['from'] ) ? $it['from'] : '' );
			}
		}
		if ( in_array( $type, array( 'jsonld', 'meta', 'redirect', 'faq', 'alt_text' ), true ) ) {
			foreach ( $paths as $p ) {
				if ( $p && '*' !== $p && self::is_protected( $p ) ) {
					return 'Geschützte Seite (Preise/Buchung): ' . $p . ' wird nicht verändert.';
				}
			}
		}
		if ( 'jsonld' === $type && ( empty( $payload['schema'] ) || ! is_array( $payload['schema'] ) ) ) {
			return 'JSON-LD fehlt.';
		}
		if ( in_array( $type, array( 'robots', 'llms_txt' ), true ) && ( ! isset( $payload['body'] ) || strlen( $payload['body'] ) > 100000 ) ) {
			return 'Inhalt fehlt oder ist zu groß.';
		}
		if ( 'redirect' === $type ) {
			foreach ( (array) ( $payload['items'] ?? array() ) as $it ) {
				$to = (string) ( $it['to'] ?? '' );
				if ( '' === $to || ( 0 !== strpos( $to, '/' ) && wp_parse_url( $to, PHP_URL_HOST ) !== wp_parse_url( home_url(), PHP_URL_HOST ) ) ) {
					return 'Weiterleitungen dürfen nur auf diese Website zeigen.';
				}
			}
		}
		return true;
	}
}
