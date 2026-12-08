<?php
/**
 * Einstellungsseite: Koppeln mit GEO Offset, Notbremse pro Fix, Berechtigungen und geschützte Pfade.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class GEO_Offset_Admin {

	const LABELS = array(
		'jsonld'   => 'Strukturierte Daten (JSON-LD)',
		'robots'   => 'robots.txt',
		'llms_txt' => 'llms.txt',
		'meta'     => 'Meta-Titel und -Beschreibungen',
		'redirect' => 'Weiterleitungen',
		'alt_text' => 'Alt-Texte',
		'faq'      => 'FAQ-Blöcke (sichtbarer Text)',
		'draft'    => 'Neue Inhalte als Entwurf',
	);

	public static function init() {
		add_action( 'admin_menu', array( __CLASS__, 'menu' ) );
		add_action( 'admin_post_geo_offset_pair', array( __CLASS__, 'pair' ) );
		add_action( 'admin_post_geo_offset_unpair', array( __CLASS__, 'unpair' ) );
		add_action( 'admin_post_geo_offset_local', array( __CLASS__, 'save_local' ) );
		add_action( 'admin_post_geo_offset_toggle', array( __CLASS__, 'toggle' ) );
		add_filter( 'plugin_action_links_' . plugin_basename( GEO_OFFSET_FILE ), function ( $links ) {
			array_unshift( $links, '<a href="' . esc_url( admin_url( 'options-general.php?page=geo-offset' ) ) . '">Einstellungen</a>' );
			return $links;
		} );
	}

	public static function menu() {
		add_options_page( 'GEO Offset', 'GEO Offset', 'manage_options', 'geo-offset', array( __CLASS__, 'page' ) );
	}

	private static function back( $msg, $type = 'success' ) {
		wp_safe_redirect( add_query_arg( array( 'page' => 'geo-offset', 'geo_msg' => rawurlencode( $msg ), 'geo_type' => $type ), admin_url( 'options-general.php' ) ) );
		exit;
	}

	public static function pair() {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( 'Keine Berechtigung.' );
		}
		check_admin_referer( 'geo_offset_pair' );
		$server = esc_url_raw( trim( wp_unslash( $_POST['server'] ?? '' ) ) );
		$code   = strtoupper( sanitize_text_field( wp_unslash( $_POST['code'] ?? '' ) ) );
		if ( ! $server || ! $code ) {
			self::back( 'Bitte Adresse und Kopplungscode eingeben.', 'error' );
		}
		if ( 0 !== strpos( $server, 'https://' ) && ! ( defined( 'WP_DEBUG' ) && WP_DEBUG ) ) {
			self::back( 'Die GEO-Offset-Adresse muss mit https:// beginnen.', 'error' );
		}
		$res = wp_remote_post(
			untrailingslashit( $server ) . '/api/wp/pair',
			array(
				'timeout' => 20,
				'headers' => array( 'Content-Type' => 'application/json' ),
				'body'    => wp_json_encode(
					array(
						'code'           => $code,
						'site_url'       => home_url( '/' ),
						'plugin_version' => GEO_OFFSET_VERSION,
						'wp_version'     => get_bloginfo( 'version' ),
						'seo_plugin'     => GEO_Offset_API::seo_plugin(),
					)
				),
			)
		);
		if ( is_wp_error( $res ) ) {
			self::back( 'GEO Offset nicht erreichbar: ' . $res->get_error_message(), 'error' );
		}
		$body = json_decode( wp_remote_retrieve_body( $res ), true );
		if ( 200 !== wp_remote_retrieve_response_code( $res ) || empty( $body['secret'] ) ) {
			self::back( isset( $body['message'] ) ? $body['message'] : 'Kopplung fehlgeschlagen.', 'error' );
		}
		GEO_Offset_Store::save_connection(
			array(
				'server'        => untrailingslashit( $server ),
				'site_id'       => (int) $body['site_id'],
				'secret'        => (string) $body['secret'],
				'preview_token' => (string) $body['preview_token'],
				'client_name'   => (string) ( $body['client_name'] ?? '' ),
				'paired_at'     => time(),
			)
		);
		self::back( 'Verbunden mit GEO Offset' . ( ! empty( $body['client_name'] ) ? ' (' . $body['client_name'] . ')' : '' ) . '.' );
	}

	public static function unpair() {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( 'Keine Berechtigung.' );
		}
		check_admin_referer( 'geo_offset_unpair' );
		GEO_Offset_Store::save_connection( array() );
		self::back( 'Verbindung getrennt. Bereits live geschaltete Änderungen bleiben aktiv, bis du sie unten abschaltest oder das Plugin deaktivierst.' );
	}

	public static function save_local() {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( 'Keine Berechtigung.' );
		}
		check_admin_referer( 'geo_offset_local' );
		$perms = array();
		foreach ( array_keys( self::LABELS ) as $k ) {
			$perms[ $k ] = ! empty( $_POST['perm'][ $k ] );
		}
		GEO_Offset_Store::save_local(
			array(
				'permissions' => $perms,
				'protected'   => sanitize_textarea_field( wp_unslash( $_POST['protected'] ?? '' ) ),
			)
		);
		GEO_Offset_Store::flush_cache();
		self::back( 'Gespeichert.' );
	}

	public static function toggle() {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( 'Keine Berechtigung.' );
		}
		check_admin_referer( 'geo_offset_toggle' );
		GEO_Offset_Store::set_local_off( (int) ( $_POST['id'] ?? 0 ), ! empty( $_POST['off'] ) );
		self::back( ! empty( $_POST['off'] ) ? 'Änderung auf dieser Website abgeschaltet.' : 'Änderung wieder eingeschaltet.' );
	}

	public static function page() {
		$c     = GEO_Offset_Store::connection();
		$local = GEO_Offset_Store::local();
		$fixes = GEO_Offset_Store::all();
		$state = array( 'live' => 'Live', 'staging' => 'Staging (nur Vorschau)', 'off' => 'Aus' );
		?>
		<div class="wrap">
			<h1>GEO Offset</h1>
			<?php if ( isset( $_GET['geo_msg'] ) ) : // phpcs:ignore WordPress.Security.NonceVerification ?>
				<div class="notice notice-<?php echo 'error' === ( $_GET['geo_type'] ?? '' ) ? 'error' : 'success'; // phpcs:ignore ?> is-dismissible"><p><?php echo esc_html( rawurldecode( wp_unslash( $_GET['geo_msg'] ) ) ); // phpcs:ignore ?></p></div>
			<?php endif; ?>

			<h2>Verbindung</h2>
			<?php if ( GEO_Offset_Store::is_connected() ) : ?>
				<p>Verbunden mit <strong><?php echo esc_html( $c['server'] ); ?></strong><?php echo $c['client_name'] ? ' als <strong>' . esc_html( $c['client_name'] ) . '</strong>' : ''; ?> seit <?php echo esc_html( wp_date( get_option( 'date_format' ), $c['paired_at'] ) ); ?>.</p>
				<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
					<?php wp_nonce_field( 'geo_offset_unpair' ); ?><input type="hidden" name="action" value="geo_offset_unpair" />
					<?php submit_button( 'Verbindung trennen', 'secondary', 'submit', false ); ?>
				</form>
			<?php else : ?>
				<p>In GEO Offset beim Kunden unter <em>Fixes › Website-Verbindung</em> einen Kopplungscode erzeugen und hier eintragen. Es wird kein WordPress-Passwort übertragen.</p>
				<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
					<?php wp_nonce_field( 'geo_offset_pair' ); ?><input type="hidden" name="action" value="geo_offset_pair" />
					<table class="form-table" role="presentation">
						<tr><th scope="row"><label for="geo-server">GEO-Offset-Adresse</label></th><td><input id="geo-server" name="server" type="url" class="regular-text" value="<?php echo esc_attr( $c['server'] ?? 'https://geo.eatto100.de' ); ?>" required /></td></tr>
						<tr><th scope="row"><label for="geo-code">Kopplungscode</label></th><td><input id="geo-code" name="code" class="regular-text" placeholder="ABCD-EFGH" required style="text-transform:uppercase;letter-spacing:.08em" /></td></tr>
					</table>
					<?php submit_button( 'Verbinden' ); ?>
				</form>
			<?php endif; ?>

			<h2>Aktive Änderungen</h2>
			<p>Jede Änderung ist ein eigener Eintrag und lässt sich hier sofort abschalten (Notbremse). Theme und Inhalte werden nicht verändert.</p>
			<table class="widefat striped">
				<thead><tr><th>#</th><th>Art</th><th>Seiten</th><th>Zustand</th><th></th></tr></thead>
				<tbody>
				<?php if ( ! $fixes ) : ?>
					<tr><td colspan="5">Noch keine Änderungen.</td></tr>
				<?php endif; ?>
				<?php foreach ( $fixes as $f ) : ?>
					<tr>
						<td><?php echo (int) $f['id']; ?></td>
						<td><?php echo esc_html( self::LABELS[ $f['type'] ] ?? $f['type'] ); ?></td>
						<td><?php echo esc_html( implode( ', ', array_slice( $f['targets'], 0, 4 ) ) . ( count( $f['targets'] ) > 4 ? ' …' : '' ) ); ?></td>
						<td><?php echo esc_html( $state[ $f['state'] ] ?? $f['state'] ); ?><?php echo $f['local_off'] ? ' · <strong>lokal abgeschaltet</strong>' : ''; ?></td>
						<td>
							<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
								<?php wp_nonce_field( 'geo_offset_toggle' ); ?><input type="hidden" name="action" value="geo_offset_toggle" /><input type="hidden" name="id" value="<?php echo (int) $f['id']; ?>" />
								<input type="hidden" name="off" value="<?php echo $f['local_off'] ? '' : '1'; ?>" />
								<button class="button" type="submit"><?php echo $f['local_off'] ? 'Wieder einschalten' : 'Abschalten'; ?></button>
							</form>
						</td>
					</tr>
				<?php endforeach; ?>
				</tbody>
			</table>

			<h2>Berechtigungen und Schutz</h2>
			<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
				<?php wp_nonce_field( 'geo_offset_local' ); ?><input type="hidden" name="action" value="geo_offset_local" />
				<table class="form-table" role="presentation">
					<tr><th scope="row">GEO Offset darf ändern</th><td>
						<?php foreach ( self::LABELS as $k => $label ) : ?>
							<label style="display:block;margin-bottom:4px"><input type="checkbox" name="perm[<?php echo esc_attr( $k ); ?>]" value="1" <?php checked( ! empty( $local['permissions'][ $k ] ) ); ?> /> <?php echo esc_html( $label ); ?></label>
						<?php endforeach; ?>
					</td></tr>
					<tr><th scope="row"><label for="geo-protected">Geschützte Pfade</label></th><td>
						<textarea id="geo-protected" name="protected" rows="8" class="large-text code"><?php echo esc_textarea( $local['protected'] ); ?></textarea>
						<p class="description">Ein Pfad pro Zeile. Auf diesen Seiten (und darunter) ändert GEO Offset nie etwas: Preise, Buchung, Warenkorb. WooCommerce-Seiten sind automatisch geschützt.</p>
					</td></tr>
				</table>
				<?php submit_button( 'Speichern' ); ?>
			</form>
		</div>
		<?php
	}
}
