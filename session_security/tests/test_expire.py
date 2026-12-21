from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait

from .test_base import WAIT_TIME, BaseLiveServerTestCase

# Make the script believe the session has expired, as if the user had been
# idle for longer than expireAfter.
EXPIRE = """
var s = window.sessionSecurity;
s.lastActivity = new Date(Date.now() - (s.expireAfter + 5) * 1000);
s.apply();
"""


class ExpireTestCase(BaseLiveServerTestCase):

    def setUp(self):
        super().setUp()
        self.sel.switch_to.window(self.sel.window_handles[0])

    def expire_and_wait_for_next_page(self):
        self.sel.execute_script('window.oldPage = true;')
        self.sel.execute_script(EXPIRE)
        WebDriverWait(self.sel, WAIT_TIME).until(
            lambda sel: sel.execute_script('return window.oldPage === undefined;')
        )

    def test_other_beforeunload_handlers_do_not_block_expire(self):
        # WebDriver never shows "Leave page?" prompts, so check the handlers
        # directly with a synthetic event instead of navigating away.
        result = self.sel.execute_script("""
            window.addEventListener('beforeunload', function(e) {
                window.otherHandlerRan = true;
                e.preventDefault();
                e.returnValue = 'unsaved changes';
            });
            window.onbeforeunload = function() { return 'unsaved changes'; };

            function leave() {
                window.otherHandlerRan = false;
                var e = new Event('beforeunload', {cancelable: true});
                window.dispatchEvent(e);
                return {ran: window.otherHandlerRan, blocked: e.defaultPrevented};
            }
            var before = leave();
            window.sessionSecurity.expired = true;
            return [before, leave()];
        """)
        self.assertEqual(result[0], {'ran': True, 'blocked': True})
        self.assertEqual(result[1], {'ran': False, 'blocked': False})

    def test_expire_does_not_resubmit_post(self):
        self.sel.get(f'{self.live_server_url}/admin/auth/user/add/')
        self.sel.find_element(By.NAME, '_save').click()
        WebDriverWait(self.sel, WAIT_TIME).until(
            lambda sel: sel.find_elements(By.CLASS_NAME, 'errornote')
        )
        self.expire_and_wait_for_next_page()
        navigation = self.sel.execute_script(
            "return performance.getEntriesByType('navigation')[0].type;"
        )
        self.assertEqual(navigation, 'navigate')
