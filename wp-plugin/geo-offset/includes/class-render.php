<?php
/**
 * Spielt aktive Fixes über WordPress-Hooks aus. Im Vorschau-Modus (Link mit Token aus GEO Offset)
 * werden zusätzlich die Fixes auf "Staging" gezeigt; Besucher sehen davon nichts.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class GEO_Offset_Render {

	const PREVIEW_COOKIE = 'geo_offset_preview';

	private static $preview = false;

	public static function init() {
		add_action( 'init', array( __CLASS__, 'detect_preview' ), 1 );
		add_action( 'init', array( __CLASS__, 'serve_llms_txt' ), 2 );
		add_action( 'template_redirect', array( __CLASS__, 'redirects' ), 1 );
		add_filter( 'robots_txt', array( __CLASS__, 'robots_txt' ), 999, 2 );
		add_action( 'wp_head', array( __CLASS__, 'head' ), 2 );
		add_filter( 'the_content', array( __CLASS__, 'content' ), 20 );
		add_filter( 'wp_get_attachment_image_attributes', array( __CLASS__, 'attachment_alt' ), 20, 2 );

		// Meta-Angaben: über die Filter des SEO-Plugins, sonst eigene Ausgabe.
		add_filter( 'pre_get_document_title', array( __CLASS__, 'title' ), 999 );
		add_filter( 'wpseo_title', array( __CLASS__, 'title' ), 999 );
		add_filter( 'wpseo_metadesc', array( __CLASS__, 'description' ), 999 );
		add_filter( 'wpseo_opengraph_desc', array( __CLASS__, 'description' ), 999 );
		add_filter( 'rank_math/frontend/title', array( __CLASS__, 'title' ), 999 );
		add_filter( 'rank_math/frontend/description', array( __CLASS__, 'description' ), 999 );
		add_filter( 'seopress_titles_title', array( __CLASS__, 'title' ), 999 );
		add_filter( 'seopress_titles_desc', array( __CLASS__, 'description' ), 999 );
		add_filter( 'aioseo_title', array( __CLASS__, 'title' ), 999 );
		add_filter( 'aioseo_description', array( __CLASS__, 'description' ), 999 );
	}

	/* ---------- Vorschau ---------- */

	public static function detect_preview() {
		$c = GEO_Offset_Store::connection();
		if ( empty( $c['preview_token'] ) ) {
			return;
		}
		$given = '';
		if ( isset( $_GET['geo_offset_preview'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification
			$given = sanitize_text_field( wp_unslash( $_GET['geo_offset_preview'] ) ); // phpcs:ignore WordPress.Security.NonceVerification
			if ( hash_equals( $c['preview_token'], $given ) && ! headers_sent() ) {
				setcookie( self::PREVIEW_COOKIE, $given, time() + HOUR_IN_SECONDS, COOKIEPATH ?: '/', COOKIE_DOMAIN, is_ssl(), true );
			}
		} elseif ( isset( $_COOKIE[ self::PREVIEW_COOKIE ] ) ) {
			$given = sanitize_text_field( wp_unslash( $_COOKIE[ self::PREVIEW_COOKIE ] ) );
		}
		if ( $given && hash_equals( $c['preview_token'], $given ) ) {
			self::$preview = true;
			if ( ! defined( 'DONOTCACHEPAGE' ) ) {
				define( 'DONOTCACHEPAGE', true );
			}
			if ( ! headers_sent() ) {
				nocache_headers();
				header( 'X-Robots-Tag: noindex, nofollow' );
			}
			add_action( 'wp_footer', array( __CLASS__, 'preview_badge' ) );
		}
	}

	public static function preview_badge() {
		echo '<div style="position:fixed;bottom:16px;left:16px;z-index:999999;background:#C0185A;color:#fff;font:600 13px/1.3 system-ui,sans-serif;padding:8px 12px;border-radius:8px;box-shadow:0 6px 20px rgba(0,0,0,.25)">GEO Offset Vorschau: Änderungen auf Staging sind sichtbar</div>';
	}

	private static function fixes( $type ) {
		return array_values(
			array_filter(
				GEO_Offset_Store::active( self::$preview ),
				function ( $f ) use ( $type ) {
					return $f['type'] === $type;
				}
			)
		);
	}

	private static function current_path() {
		$uri = isset( $_SERVER['REQUEST_URI'] ) ? wp_unslash( $_SERVER['REQUEST_URI'] ) : '/'; // phpcs:ignore WordPress.Security.ValidatedSanitizedInput
		return GEO_Offset_Guard::normalize_path( $uri );
	}

	private static function matches( array $targets ) {
		$p = self::current_path();
		foreach ( $targets as $t ) {
			if ( '*' === $t || GEO_Offset_Guard::normalize_path( $t ) === $p ) {
				return true;
			}
		}
		return false;
	}

	/* ---------- Dateien ---------- */

	public static function serve_llms_txt() {
		if ( '/llms.txt' !== self::current_path() ) {
			return;
		}
		$f = self::fixes( 'llms_txt' );
		if ( ! $f ) {
			return;
		}
		$f = end( $f );
		status_header( 200 );
		header( 'Content-Type: text/plain; charset=utf-8' );
		header( 'X-Robots-Tag: noindex' );
		echo (string) $f['payload']['body']; // phpcs:ignore WordPress.Security.EscapeOutput -- Klartextdatei
		exit;
	}

	public static function robots_txt( $output, $public ) {
		$f = self::fixes( 'robots' );
		if ( ! $f ) {
			return $output;
		}
		$f = end( $f );
		return (string) $f['payload']['body'];
	}

	public static function redirects() {
		if ( is_admin() ) {
			return;
		}
		$p = self::current_path();
		foreach ( self::fixes( 'redirect' ) as $f ) {
			foreach ( (array) ( $f['payload']['items'] ?? array() ) as $it ) {
				if ( GEO_Offset_Guard::normalize_path( $it['from'] ?? '' ) === $p ) {
					$to   = (string) $it['to'];
					$code = in_array( (int) ( $it['code'] ?? 301 ), array( 301, 302, 307, 308 ), true ) ? (int) $it['code'] : 301;
					wp_safe_redirect( 0 === strpos( $to, '/' ) ? home_url( $to ) : $to, $code, 'GEO Offset' );
					exit;
				}
			}
		}
	}

	/* ---------- Kopfbereich ---------- */

	public static function head() {
		foreach ( self::fixes( 'jsonld' ) as $f ) {
			if ( self::matches( $f['targets'] ) ) {
				self::ld( $f['payload']['schema'], 'geo-offset-fix-' . $f['id'] );
			}
		}
		foreach ( self::fixes( 'faq' ) as $f ) {
			if ( self::matches( array( $f['payload']['path'] ?? '' ) ) && ! empty( $f['payload']['items'] ) ) {
				$schema = array(
					'@context'   => 'https://schema.org',
					'@type'      => 'FAQPage',
					'mainEntity' => array_map(
						function ( $i ) {
							return array(
								'@type'          => 'Question',
								'name'           => wp_strip_all_tags( $i['q'] ),
								'acceptedAnswer' => array( '@type' => 'Answer', 'text' => wp_strip_all_tags( $i['a'] ) ),
							);
						},
						(array) $f['payload']['items']
					),
				);
				self::ld( $schema, 'geo-offset-fix-' . $f['id'] );
			}
		}
		// Meta-Beschreibung nur selbst ausgeben, wenn kein SEO-Plugin das übernimmt.
		if ( ! GEO_Offset_API::seo_plugin() ) {
			$d = self::description( '' );
			if ( $d ) {
				echo '<meta name="description" content="' . esc_attr( $d ) . '" />' . "\n";
			}
		}
	}

	private static function ld( $schema, $cls ) {
		echo '<script type="application/ld+json" class="' . esc_attr( $cls ) . '">' . wp_json_encode( $schema, JSON_HEX_TAG | JSON_HEX_AMP | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ) . "</script>\n";
	}

	private static function meta_item() {
		$p = self::current_path();
		$found = null;
		foreach ( self::fixes( 'meta' ) as $f ) {
			foreach ( (array) ( $f['payload']['items'] ?? array() ) as $it ) {
				if ( GEO_Offset_Guard::normalize_path( $it['path'] ?? '' ) === $p ) {
					$found = $it;
				}
			}
		}
		return $found;
	}

	public static function title( $title ) {
		if ( is_admin() ) {
			return $title;
		}
		$it = self::meta_item();
		return $it && ! empty( $it['title'] ) ? wp_strip_all_tags( $it['title'] ) : $title;
	}

	public static function description( $desc ) {
		if ( is_admin() ) {
			return $desc;
		}
		$it = self::meta_item();
		return $it && ! empty( $it['description'] ) ? wp_strip_all_tags( $it['description'] ) : $desc;
	}

	/* ---------- Inhalt ---------- */

	public static function content( $html ) {
		if ( is_admin() || ! in_the_loop() || ! is_main_query() ) {
			return $html;
		}
		// FAQ-Block anhängen
		foreach ( self::fixes( 'faq' ) as $f ) {
			if ( ! self::matches( array( $f['payload']['path'] ?? '' ) ) || empty( $f['payload']['items'] ) ) {
				continue;
			}
			$out  = '<section class="geo-offset-faq" id="geo-offset-faq-' . (int) $f['id'] . '">';
			$out .= '<h2>' . esc_html( $f['payload']['heading'] ?? 'Häufige Fragen' ) . '</h2>';
			foreach ( (array) $f['payload']['items'] as $i ) {
				$out .= '<details class="geo-offset-faq__item"><summary><strong>' . esc_html( $i['q'] ) . '</strong></summary><p>' . esc_html( $i['a'] ) . '</p></details>';
			}
			$out  .= '</section>';
			$html .= $out;
		}
		// Leere Alt-Texte in eingebetteten Bildern ergänzen
		$alts = self::alt_map();
		if ( $alts ) {
			$html = preg_replace_callback(
				'/<img\b[^>]*>/i',
				function ( $m ) use ( $alts ) {
					$tag = $m[0];
					if ( preg_match( '/\balt\s*=\s*"[^"]+"/i', $tag ) ) {
						return $tag;
					}
					if ( ! preg_match( '/\bsrc\s*=\s*"([^"]+)"/i', $tag, $s ) ) {
						return $tag;
					}
					$key = self::img_key( $s[1] );
					if ( ! isset( $alts[ $key ] ) ) {
						return $tag;
					}
					$alt = ' alt="' . esc_attr( $alts[ $key ] ) . '"';
					$tag = preg_replace( '/\salt\s*=\s*("")|\salt\s*=\s*(\'\')/i', '', $tag );
					return preg_replace( '/<img\b/i', '<img' . $alt, $tag, 1 );
				},
				$html
			);
		}
		return $html;
	}

	/** Dateiname ohne Größen-Suffix (bild-300x200.jpg = bild.jpg). */
	private static function img_key( $src ) {
		$base = strtolower( basename( (string) wp_parse_url( $src, PHP_URL_PATH ) ) );
		return preg_replace( '/-\d+x\d+(?=\.[a-z0-9]+$)/', '', $base );
	}

	private static $alt_map = null;

	private static function alt_map() {
		if ( null === self::$alt_map ) {
			self::$alt_map = array();
			foreach ( self::fixes( 'alt_text' ) as $f ) {
				foreach ( (array) ( $f['payload']['items'] ?? array() ) as $it ) {
					if ( ! empty( $it['src'] ) && ! empty( $it['alt'] ) ) {
						self::$alt_map[ self::img_key( $it['src'] ) ] = $it['alt'];
					}
				}
			}
		}
		return self::$alt_map;
	}

	public static function attachment_alt( $attr, $attachment ) {
		if ( ! empty( $attr['alt'] ) ) {
			return $attr;
		}
		$alts = self::alt_map();
		$key  = isset( $attr['src'] ) ? self::img_key( $attr['src'] ) : '';
		if ( $key && isset( $alts[ $key ] ) ) {
			$attr['alt'] = $alts[ $key ];
		}
		return $attr;
	}
}
