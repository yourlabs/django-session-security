// Use 'yourlabs' as namespace.
if (window.yourlabs == undefined) window.yourlabs = {};

// Session security constructor. These are the required options:
//
// - pingUrl: url to ping with last activity in this tab to get global last
//   activity time,
// - warnAfter: number of seconds of inactivity before warning,
// - expireAfter: number of seconds of inactivity before expiring the session.
//
// Optional options:
//
// - confirmFormDiscard: message that will be shown when the user tries to
//   leave a page with unsaved form data. Setting this will enable an
//   onbeforeunload handler that doesn't block expire().
// - events: a list of event types to watch for activity updates.
// - returnToUrl: a url to redirect users to expired sessions to. If this is not defined we load the current url again (with GET)
yourlabs.SessionSecurity = function(options) {
    // **HTML element** that should show to warn the user that his session will
    // expire.
    this.$warning = $('#session_security_warning');

    // Last recorded activity datetime.
    this.lastActivity = new Date();

    // Events that would trigger an activity
    this.events = ['mousemove', 'scroll', 'keyup', 'click', 'touchstart', 'touchend', 'touchmove'];

    // Set a default counter element
    this.counterElementID = 'session_security_counter'

    // Merge the options dict here.
    $.extend(this, options);

    // Bind activity events to update this.lastActivity.
    var $document = $(document);
    for(var i=0; i<this.events.length; i++) {
        if ($document[this.events[i]]) {
            $document[this.events[i]]($.proxy(this.activity, this));
        }
    }

    // Once the session has expired, no other beforeunload handler on the
    // page (an editor, a form guard...) may cancel leaving it: the browser
    // would ask "Leave page?" and keep the page, with its data, on screen.
    // A capturing listener on window runs before non-capturing ones and
    // before window.onbeforeunload.
    var self = this;
    window.addEventListener('beforeunload', function(e) {
        if (self.expired) {
            e.stopImmediatePropagation();
        }
    }, true);

    // Initialize timers.
    this.apply()

    if (this.confirmFormDiscard) {
        window.onbeforeunload = $.proxy(this.onbeforeunload, this);
        $document.on('change', ':input', $.proxy(this.formChange, this));
        $document.on('submit', 'form', $.proxy(this.formClean, this));
        $document.on('reset', 'form', $.proxy(this.formClean, this));
    }
}

yourlabs.SessionSecurity.prototype = {
    // Called when there has been no activity for more than expireAfter
    // seconds.
    expire: function() {
        this.expired = true;
        var logoutForm = document.getElementById('session_security_logout_form');
        if (logoutForm) {
            logoutForm.submit();
        } else if (this.returnToUrl !== undefined) {
            window.location.href = this.returnToUrl;
        } else {
            // Not location.reload(): reloading a page that is the result of
            // a POST submits the form again, and the browser asks the user to
            // confirm that, keeping the page on screen. A GET to the same url
            // lets the middleware log the user out.
            window.location.replace(window.location.href.split('#')[0]);
        }
    },

    // Called when there has been no activity for more than warnAfter
    // seconds.
    showWarning: function() {
        this.$warning.fadeIn('slow');
        this.$warning.attr('aria-hidden', 'false');
        $('.session_security_modal').focus();
    },

    // Called to hide the warning, for example if there has been activity on
    // the server side - in another browser tab.
    hideWarning: function() {
        this.$warning.hide();
        this.$warning.attr('aria-hidden', 'true');
    },

    // Called by click, scroll, mousemove, keyup, touchstart, touchend, touchmove
    activity: function() {
        var now = new Date();
        if (now - this.lastActivity < 1000)
            // Throttle these checks to once per second
            return;

        var idleFor = Math.floor((now - this.lastActivity) / 1000);
        this.lastActivity = now;

        if (idleFor >= this.expireAfter) {
            // Enforces checking whether a user's session is expired. This
            // ensures a user being redirected instead of waiting until nextPing.
            this.expire();
        }

        if (this.$warning.is(':visible')) {
            // Inform the server that the user came back manually, this should
            // block other browser tabs from expiring.
            this.ping();
            // The hideWarning should only be called when the warning is visible
            this.hideWarning();
        }
    },

    // Hit the PingView with the number of seconds since last activity.
    ping: function() {
        var idleFor = Math.floor((new Date() - this.lastActivity) / 1000);

        $.ajax(this.pingUrl, {
            data: {idleFor: idleFor},
            cache: false,
            success: $.proxy(this.pong, this),
            // In case of network error, we still want to hide potentially
            // confidential data !!
            error: $.proxy(this.apply, this),
            dataType: 'json',
            type: 'get'
        });
    },

    // Callback to process PingView response.
    pong: function(data) {
        if (data == 'logout') return this.expire();

        this.lastActivity = new Date();
        this.lastActivity.setSeconds(this.lastActivity.getSeconds() - data);
        this.apply();
    },

    // Apply warning or expiry, setup next ping
    apply: function() {
        // Cancel timeout if any, since we're going to make our own
        clearTimeout(this.timeout);
        let nextPing;
        var idleFor = Math.floor((new Date() - this.lastActivity) / 1000);

        if (idleFor >= this.expireAfter) {
            return this.expire();
        } else if (idleFor >= this.warnAfter) {
            if (!this.counterStarted && this.counterElementID){
                this.startCounter();
            }
            this.showWarning();
            nextPing = this.expireAfter - idleFor;
        } else {
            this.hideWarning();
            if (this.counterStarted && this.counterElementID){
                this.stopCounter();
            }
            nextPing = this.warnAfter - idleFor;
        }

        // setTimeout expects the timeout value not to exceed
        // a 32-bit unsigned int, so cap the value
        var milliseconds = Math.min(nextPing * 1000, 2147483647)
        this.timeout = setTimeout($.proxy(this.ping, this), milliseconds);
    },

    startCounter: function(){
        let expireAfter = this.expireAfter;
        let warnAfter = this.warnAfter;
        let defaultTimeLeft = expireAfter - warnAfter;
        let elementTarget = this.counterElementID;
        let counterStarted = false;
        if (!this.counterStarted) {
            document.getElementById(elementTarget).innerHTML = defaultTimeLeft.toString();
            counterStarted = true;
        }
        var t = new Date();
        t.setSeconds(t.getSeconds() + defaultTimeLeft);
        this.counterTimeout = setInterval(function() {
            var now = new Date().getTime();
            var distance = t - now;
            var seconds = Math.floor((distance % (1000 * expireAfter)) / 1000);
            if (distance > 0) {
                document.getElementById(elementTarget).innerHTML = seconds.toString();
            }
        }, 1000);
        this.counterStarted = counterStarted;
    },

    stopCounter: function(){
      clearTimeout(this.counterTimeout);
      this.counterStarted = false;
      let defaultTimeLeft = this.expireAfter - this.warnAfter;
      document.getElementById(this.counterElementID).innerHTML = defaultTimeLeft.toString();
    },

    // onbeforeunload handler.
    onbeforeunload: function(e) {
        if ($('form[data-dirty]').length && !this.expired) {
            return this.confirmFormDiscard;
        }
    },

    // When an input change, set data-dirty attribute on its form.
    formChange: function(e) {
        $(e.target).closest('form').attr('data-dirty', true);
    },

    // When a form is submitted or resetted, unset data-dirty attribute.
    formClean: function(e) {
        $(e.target).removeAttr('data-dirty');
    }
}
