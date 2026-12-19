"""Exercise the Task Pilot Magpie plugin page with a temporary profile and Chromium."""
import json
import os
import secrets
import socket
import subprocess
import sys
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
BIN = 'magpie.com' if os.name == 'nt' else 'magpie'


def address():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return '127.0.0.1:' + str(sock.getsockname()[1])


def check(home):
    env = {k: os.environ[k] for k in ('PATH', 'SystemRoot') if k in os.environ}
    env.update({k: home for k in ('TEMP', 'TMP', 'USERPROFILE', 'HOME', 'LOCALAPPDATA', 'APPDATA')})
    addr = address()
    env.update(MAGPIE_ADDR=address(), MAGPIE_WEB_KEY=secrets.token_hex(24), XDG_CONFIG_HOME=str(Path(home) / '.config'))

    def cli(*args):
        return subprocess.check_output([BIN, *args], env=env, cwd=home, timeout=20, encoding='utf-8')

    cli('plugin', 'add', str(ROOT))
    cli('provider', 'add', 'demo', 'url=http://' + address() + '/v1', 'key=localtest',
        'models=gpt-local,deepseek-flash,gemini-helium,claude-opus,claude-sonnet')
    subprocess.run(['node', 'setup.mjs', 'install'], env=env, cwd=ROOT, check=True, timeout=60)
    initial = json.loads(cli('plugin', 'options', str(ROOT)))
    assert initial['models']['frontend'] == 'demo/gemini-helium'
    assert initial['efforts']['frontend']
    assert initial['models']['test'] == 'demo/claude-sonnet'
    server = subprocess.Popen([BIN, 'web', '--no-open', '--gateway', '--addr', addr], cwd=home, env=env,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page(viewport={'width': 1160, 'height': 1000}, locale='zh-CN')
            page.set_default_timeout(10000)
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            def dismiss(wait=False):
                if wait:
                    try:
                        page.wait_for_selector('#modal:not([hidden]) .wn-h', timeout=3500)
                    except Exception:
                        pass
                modal = page.locator('#modal')
                if modal.is_visible() and 'wn-h' in (modal.inner_html() or ''):
                    quiet = modal.locator('.wn-quiet input')
                    if quiet.count() and not quiet.is_checked():
                        quiet.check()
                    close = modal.locator('.bar button.primary')
                    if close.count():
                        close.click()

            page.goto('http://' + addr + '/?k=' + env['MAGPIE_WEB_KEY'])
            page.goto('http://' + addr + '/?view=plugins')
            dismiss(wait=True)
            tab = page.locator('button[data-plugin-page]', has_text='任务路由')
            expect(tab).to_be_attached()
            tab.evaluate('button => button.click()')
            frame = page.frame_locator('iframe.plugin-frame').first
            expect(frame.locator('#roleList .role-row')).to_have_count(10)
            expect(frame.locator('#loadingState')).to_be_hidden()
            expect(frame.locator('#errorState')).to_be_hidden()
            expect(frame.locator('#appContent')).to_be_visible()
            dismiss(wait=True)
            expect(frame.locator('#model-frontend .picker-sub')).to_have_text('demo/gemini-helium')
            expect(frame.locator('#effort-frontend')).to_have_value(initial['efforts']['frontend'])
            expect(frame.locator('#tab-roles')).to_have_attribute('aria-selected', 'true')

            # Pick another model in the floating picker.
            frame.locator('#model-frontend').click()
            expect(frame.locator('#sharedPickerMenu')).to_be_visible()
            frame.locator('#sharedPickerSearch').fill('gpt-local')
            frame.locator('#sharedPickerOptions .model-option[data-value="demo/gpt-local"]').click()
            expect(frame.locator('#sharedPickerMenu')).to_be_hidden()
            expect(frame.locator('#model-frontend .picker-sub')).to_have_text('demo/gpt-local')

            # Choose reasoning effort from the model's native select.
            frame.locator('#effort-frontend').select_option('high')
            expect(frame.locator('#saveStatus')).to_contain_text('已保存')
            saved = json.loads(cli('plugin', 'options', str(ROOT)))
            assert saved['models']['frontend'] == 'demo/gpt-local'
            assert saved['efforts']['frontend'] == 'high'

            # Preview uses live unsaved choices.
            frame.locator('#tab-preview').click()
            expect(frame.locator('#panel-preview')).to_be_visible()
            frame.locator('#previewInput').fill('给订单接口补一组集成测试')
            expect(frame.locator('#pvRole')).to_contain_text('测试与验证')
            expect(frame.locator('#pvModel')).to_have_text('demo/claude-sonnet')
            expect(frame.locator('#pvEffort')).to_contain_text(initial['efforts']['test'])
            frame.locator('#previewInput').fill('[前端] 补集成测试')
            expect(frame.locator('#pvModel')).to_have_text('demo/gpt-local')
            expect(frame.locator('#pvEffort')).to_contain_text('high')

            # Settings tab and toggle persist.
            frame.locator('#tab-settings').click()
            expect(frame.locator('#panel-settings')).to_be_visible()
            frame.locator('#followPlanToggle').click()
            expect(frame.locator('#followPlanToggle')).to_have_attribute('aria-pressed', 'true')
            page.wait_for_timeout(1300)
            saved = json.loads(cli('plugin', 'options', str(ROOT)))
            assert saved['followPlan'] is True

            # Reload keeps changes.
            page.reload()
            dismiss()
            tab = page.locator('button[data-plugin-page]', has_text='任务路由')
            expect(tab).to_be_attached()
            tab.evaluate('button => button.click()')
            expect(frame.locator('#model-frontend .picker-sub')).to_have_text('demo/gpt-local')
            dismiss()
            expect(frame.locator('#effort-frontend')).to_have_value('high')

            if len(sys.argv) > 1:
                page.locator('iframe.plugin-frame').first.screenshot(path=sys.argv[1])
            # Compact layout must not overflow horizontally.
            page.locator('iframe.plugin-frame').first.evaluate("f => f.style.width='390px'")
            assert frame.locator('body').evaluate('b => b.scrollWidth <= b.clientWidth')
            assert not errors, errors
            browser.close()
            print('OK Task Pilot tab: picker, effort, preview, settings, reload, compact layout')
    finally:
        if server.poll() is None:
            if os.name == 'nt':
                subprocess.run(['taskkill.exe', '/PID', str(server.pid), '/T', '/F'], stdout=subprocess.DEVNULL)
            else:
                server.terminate()
            server.wait(timeout=10)


with tempfile.TemporaryDirectory(prefix='pilot-web-') as profile:
    check(profile)
