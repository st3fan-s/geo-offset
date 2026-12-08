<?php
/**
 * Plugin Name:       GEO Offset
 * Description:       Spielt Verbesserungen für Suchmaschinen und KI-Assistenten aus GEO Offset aus: strukturierte Daten, robots.txt, llms.txt, Meta-Angaben, Weiterleitungen, Alt-Texte und FAQ-Blöcke. Ohne Theme-Änderungen, jede Änderung einzeln abschaltbar.
 * Version:           0.1.0
 * Requires at least: 6.0
 * Requires PHP:      8.0
 * Author:            GEO Offset
 * License:           GPL-2.0-or-later
 * Text Domain:       geo-offset
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'GEO_OFFSET_VERSION', '0.1.0' );
define( 'GEO_OFFSET_FILE', __FILE__ );
define( 'GEO_OFFSET_DIR', plugin_dir_path( __FILE__ ) );

require_once GEO_OFFSET_DIR . 'includes/class-store.php';
require_once GEO_OFFSET_DIR . 'includes/class-guard.php';
require_once GEO_OFFSET_DIR . 'includes/class-api.php';
require_once GEO_OFFSET_DIR . 'includes/class-render.php';
require_once GEO_OFFSET_DIR . 'includes/class-admin.php';

register_activation_hook( __FILE__, array( 'GEO_Offset_Store', 'install' ) );

add_action( 'plugins_loaded', function () {
	GEO_Offset_Store::maybe_upgrade();
	GEO_Offset_API::init();
	GEO_Offset_Render::init();
	if ( is_admin() ) {
		GEO_Offset_Admin::init();
	}
} );
