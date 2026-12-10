<?php
$u       = currentUser();
$ini     = strtoupper(substr($u['first_name'], 0, 1) . substr($u['last_name'], 0, 1));
$unread  = getDB()->query("SELECT COUNT(*) FROM inquiries WHERE is_read=0")->fetchColumn();
$pending = getDB()->query("SELECT COUNT(*) FROM bookings WHERE status='pending'")->fetchColumn();
$ap      = $activePage ?? '';
?>
<aside class="admin-sidebar" id="adminSidebar">
  <div class="sidebar-logo">
    <a href="/admin/index.php" class="sidebar-logo-inner">
      <span class="logo-icon" style="font-size:1.5rem"><?= icon('camera') ?></span>
      <div>
        <div class="logo-text">Pixel <em>Pod</em></div>
        <span class="sidebar-tag">Admin Panel</span>
      </div>
    </a>
  </div>
  <nav class="sidebar-nav">
    <div class="sidebar-section-title">Main</div>
    <a href="/admin/index.php"     class="sidebar-link <?= $ap==='dashboard'?'active':'' ?>"><?= icon('layout-dashboard') ?> Dashboard</a>
    <a href="/admin/bookings.php"  class="sidebar-link <?= $ap==='bookings' ?'active':'' ?>">
      <?= icon('calendar-check') ?> Bookings
      <?php if($pending>0):?><span class="badge"><?=$pending?></span><?php endif;?>
    </a>
    <a href="/admin/events.php"    class="sidebar-link <?= $ap==='events'   ?'active':'' ?>"><?= icon('calendar-event') ?> Events</a>

    <div class="sidebar-section-title">Management</div>
    <a href="/admin/services.php"  class="sidebar-link <?= $ap==='services' ?'active':'' ?>"><?= icon('package') ?> Packages</a>
    <a href="/admin/customize.php" class="sidebar-link <?= $ap==='customize'?'active':'' ?>"><?= icon('adjustments') ?> Customizations</a>
    <a href="/admin/photos.php"    class="sidebar-link <?= $ap==='photos'   ?'active':'' ?>"><?= icon('camera') ?> Photo Sessions</a>
    <a href="/admin/customers.php" class="sidebar-link <?= $ap==='customers'?'active':'' ?>"><?= icon('users') ?> Customers</a>
    <a href="/admin/payments.php"  class="sidebar-link <?= $ap==='payments' ?'active':'' ?>"><?= icon('credit-card') ?> Payments</a>
    <div class="sidebar-section-title">Reports</div>
    <a href="/admin/analytics.php" class="sidebar-link <?= $ap==='analytics'?'active':'' ?>"><?= icon('chart-bar') ?> Analytics</a>
    <a href="/admin/inquiries.php" class="sidebar-link <?= $ap==='inquiries'?'active':'' ?>">
      <?= icon('message') ?> Inquiries
      <?php if($unread>0):?><span class="badge"><?=$unread?></span><?php endif;?>
    </a>

    <div class="sidebar-section-title">System</div>
    <a href="/admin/settings.php"  class="sidebar-link <?= $ap==='settings' ?'active':'' ?>"><?= icon('settings') ?> Settings</a>
    <a href="/public/index.php" target="_blank" class="sidebar-link"><?= icon('world') ?> View Website</a>
  </nav>
  <div class="sidebar-footer">
    <div class="sidebar-user">
      <div class="user-avatar"><?= $ini ?></div>
      <div>
        <div class="user-info-name">@<?= htmlspecialchars($u['username']) ?></div>
        <div class="user-info-role"><?= htmlspecialchars($u['first_name'].' '.$u['last_name']) ?> · <?= $u['role'] ?></div>
      </div>
    </div>
    <a href="/public/logout.php" class="sidebar-logout"><?= icon('logout') ?> Logout</a>
  </div>
</aside>
