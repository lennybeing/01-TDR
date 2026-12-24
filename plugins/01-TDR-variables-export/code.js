"use strict";
figma.showUI(__html__, { width: 540, height: 660, themeColors: true });
const brands = new Map([
    ['dm', 'detmir'], ['detmir', 'detmir'], ['zoo', 'zoozavr'],
    ['zoozavr', 'zoozavr'], ['eshe', 'eshe']
]);
function slug(value) {
    return value.replace(/([a-zа-яё0-9])([A-ZА-ЯЁ])/g, '$1-$2').toLowerCase()
        .replace(/[^a-zа-яё0-9]+/g, '-').replace(/^-|-$/g, '') || 'token';
}
function formatOpacity(value) {
    return String(Number(value.toFixed(4)));
}
function literal(color) {
    const rgb = [color.r, color.g, color.b].map(n => Math.round(n * 255));
    if ('a' in color && color.a < 1)
        return 'rgba(' + rgb.join(', ') + ', ' + formatOpacity(color.a) + ')';
    return '#' + rgb.map(n => n.toString(16).padStart(2, '0')).join('');
}
function groupName(path) {
    const parts = path.split('/').map(part => part.trim()).filter(Boolean);
    parts.pop();
    if (parts.length > 1 && /^_?colors?$/i.test(parts[0]))
        parts.shift();
    return parts[0] || 'Без группы';
}
function generate(collections, colors, external, opacityTokens, excluded = new Set()) {
    const warnings = new Set();
    const names = new Map();
    const prefixes = new Map();
    const used = new Set();
    function unique(base, id, taken) {
        let result = base;
        if (taken.has(result)) {
            result += '-' + slug(id);
            while (taken.has(result))
                result += '-2';
            warnings.add('Совпадение имён: ' + base + ' → ' + result);
        }
        taken.add(result);
        return result;
    }
    const sorted = (list) => list.slice().sort((a, b) => a.id < b.id ? -1 : a.id === b.id ? 0 : 1);
    const collectionNames = new Set();
    for (const c of sorted(collections)) {
        prefixes.set(c.id, unique(slug(c.name), c.id, collectionNames));
    }
    const owners = new Map();
    const groups = new Map();
    for (const v of [...sorted(colors), ...sorted(opacityTokens)]) {
        owners.set(v.id, v.variableCollectionId);
        const prefix = prefixes.get(v.variableCollectionId);
        if (!prefix)
            throw Error('Не найдена коллекция для ' + v.name);
        names.set(v.id, unique('--' + prefix + '-' + slug(v.name), v.id, used));
        const group = groups.get(v.variableCollectionId) || [];
        group.push(v);
        groups.set(v.variableCollectionId, group);
    }
    for (const [id, base] of external) {
        names.set(id, unique(base, id, used));
    }
    const opacityIds = new Set(opacityTokens.map(token => token.id));
    const overview = [];
    const native = [];
    const blocks = [];
    const edges = new Map();
    for (const c of collections) {
        const variables = groups.get(c.id);
        if (!variables)
            continue;
        const counts = new Map();
        let opacityCount = 0;
        for (const variable of variables) {
            if (opacityIds.has(variable.id)) {
                opacityCount++;
                continue;
            }
            const key = groupName(variable.name);
            counts.set(key, (counts.get(key) || 0) + 1);
        }
        const included = !excluded.has(c.id);
        overview.push({ id: c.id, included,
            name: c.name, modes: c.modes.map(mode => mode.name), count: variables.length - opacityCount, opacityCount,
            groups: [...counts].map(([name, count]) => ({ name, count }))
        });
        const seen = new Set();
        const modes = c.modes.map(mode => {
            let brand = brands.get(mode.name.trim().toLowerCase());
            if (brand && seen.has(brand)) {
                if (included)
                    warnings.add(c.name + ': повторный режим ' + mode.name + ' вынесен в отдельный атрибут.');
                brand = undefined;
            }
            if (brand)
                seen.add(brand);
            return { name: mode.name, modeId: mode.modeId, brand };
        });
        if (seen.size || slug(c.name) === 'products') {
            const missing = ['detmir', 'zoozavr', 'eshe'].filter(b => !seen.has(b));
            if (included && missing.length)
                warnings.add(c.name + ' — нет режимов: ' + missing.join(', '));
        }
        const modeNames = new Set();
        modes.sort((a, b) => Number(Boolean(b.brand)) - Number(Boolean(a.brand)));
        for (const mode of modes) {
            let selector;
            if (mode.brand) {
                selector = (mode.brand === 'detmir' ? ':root,\n' : '') + '[data-brand="' + mode.brand + '"]';
            }
            else {
                const key = unique(slug(mode.name), mode.modeId, modeNames);
                selector = '[data-mode-' + prefixes.get(c.id) + '="' + key + '"]';
                if (!seen.size && c.defaultModeId === mode.modeId)
                    selector = modes.length === 1 ? ':root' : ':root,\n' + selector;
            }
            const lines = [];
            for (const v of variables) {
                const value = v.valuesByMode[mode.modeId];
                const name = names.get(v.id);
                const modeKey = mode.brand || slug(mode.name);
                native.push({ included, id: v.id, key: names.get(v.id).slice(2) + (modes.length > 1 || mode.brand ? '-' + modeKey : ''),
                    mode: modeKey, primary: seen.size ? mode.brand === 'detmir' : mode.modeId === c.defaultModeId, value });
                if (!included)
                    continue;
                let css = 'initial';
                function reference(alias) {
                    const target = names.get(alias.id);
                    if (!target)
                        throw Error('Не удалось определить ссылку ' + v.name);
                    const owner = owners.get(alias.id);
                    if (owner && excluded.has(owner)) {
                        const source = collections.find(collection => collection.id === owner);
                        warnings.add(c.name + ' ссылается на исключённую коллекцию «' + (source && source.name) + '». Подключите её отдельно.');
                    }
                    if (external.has(alias.id))
                        warnings.add('Внешняя или недоступная ссылка: ' + target);
                    const targets = edges.get(v.id) || new Set();
                    targets.add(alias.id);
                    edges.set(v.id, targets);
                    return 'var(' + target + ')';
                }
                if (isAlias(value)) {
                    css = reference(value);
                }
                else if (typeof value === 'object' && 'color' in value && 'opacity' in value) {
                    const base = isAlias(value.color) ? reference(value.color) : literal(value.color);
                    const alpha = isAlias(value.opacity) ? reference(value.opacity) : formatOpacity(value.opacity) + '%';
                    css = 'rgb(from ' + base + ' r g b / ' + alpha + ')';
                }
                else if (typeof value === 'number') {
                    // Only numeric tokens referenced by a composed opacity are included.
                    css = formatOpacity(value) + '%';
                }
                else if (typeof value === 'object' && 'r' in value) {
                    css = literal(value);
                }
                else
                    warnings.add(c.name + ' / ' + mode.name + ': нет значения ' + v.name);
                lines.push('  ' + name + ': ' + css + ';');
            }
            if (included)
                blocks.push(selector + ' {\n' + lines.join('\n') + '\n}');
        }
    }
    const visited = new Set();
    const path = new Set();
    function visit(id) {
        if (path.has(id))
            warnings.add('Возможный цикл между режимами: ' + [...path, id].map(k => names.get(k)).join(' → '));
        if (visited.has(id))
            return;
        visited.add(id);
        path.add(id);
        for (const target of edges.get(id) || [])
            visit(target);
        path.delete(id);
    }
    for (const id of edges.keys())
        visit(id);
    return Object.assign(Object.assign({}, nativeExports(native)), { css: blocks.join('\n\n'), count: colors.filter(v => !excluded.has(v.variableCollectionId)).length, collections: overview.filter(item => item.included).length, overview, warnings: [...warnings] });
}
function isAlias(value) {
    return typeof value === 'object' && 'type' in value && value.type === 'VARIABLE_ALIAS';
}
let active = 0;
let regenerate;
async function loadColors(requestId, excluded = []) {
    active = requestId;
    regenerate = undefined;
    const send = (payload) => {
        if (active === requestId)
            figma.ui.postMessage(Object.assign({ requestId }, payload));
    };
    try {
        send({ progress: 'Читаем коллекции и цвета…' });
        const [collections, variables] = await Promise.all([
            figma.variables.getLocalVariableCollectionsAsync(),
            figma.variables.getLocalVariablesAsync('COLOR')
        ]);
        if (active !== requestId)
            return;
        send({ progress: 'Проверяем связи · цветов: ' + variables.length });
        // Snapshot Figma getters once, including values for every mode.
        const colors = variables.map(({ id, name, variableCollectionId, valuesByMode }) => ({ id, name, variableCollectionId, valuesByMode }));
        const local = new Set(colors.map(v => v.id));
        const external = new Map();
        const opacityIds = new Set();
        const opacityTokens = [];
        function track(target) {
            if (isAlias(target) && !local.has(target.id))
                external.set(target.id, '--external-' + slug(target.id));
        }
        for (const v of colors) {
            for (const value of Object.values(v.valuesByMode)) {
                if (typeof value === 'object' && 'color' in value && 'opacity' in value) {
                    track(value.color);
                    if (isAlias(value.opacity))
                        opacityIds.add(value.opacity.id);
                }
                else
                    track(value);
            }
        }
        if (opacityIds.size) {
            const numbers = await figma.variables.getLocalVariablesAsync('FLOAT');
            if (active !== requestId)
                return;
            const byId = new Map(numbers.map(v => [v.id, v]));
            // Set iteration also visits newly discovered dependencies, once per ID.
            for (const id of opacityIds) {
                const token = byId.get(id);
                if (!token) {
                    external.set(id, '--external-' + slug(id));
                    continue;
                }
                const { name, variableCollectionId, valuesByMode } = token;
                opacityTokens.push({ id, name, variableCollectionId, valuesByMode });
                for (const value of Object.values(valuesByMode))
                    if (isAlias(value))
                        opacityIds.add(value.id);
            }
        }
        if (external.size) {
            send({ progress: 'Внешние ссылки: ' + external.size + ' · уточняем имена…' });
            const pending = [...external.keys()];
            const groups = new Map();
            let expired = false;
            async function worker() {
                while (pending.length && !expired && active === requestId) {
                    const id = pending.pop();
                    const target = await figma.variables.getVariableByIdAsync(id).catch(() => null);
                    if (!target || expired || active !== requestId)
                        continue;
                    const key = target.variableCollectionId;
                    if (!groups.has(key))
                        groups.set(key, figma.variables.getVariableCollectionByIdAsync(key).catch(() => null));
                    const group = await groups.get(key);
                    if (!expired)
                        external.set(id, '--' + (group ? slug(group.name) : 'external') + '-' + slug(target.name));
                }
            }
            let timer = 0;
            try {
                await Promise.race([
                    Promise.all(Array.from({ length: Math.min(6, pending.length) }, worker)),
                    new Promise(resolve => { timer = setTimeout(resolve, 4000); })
                ]);
            }
            finally {
                expired = true;
                clearTimeout(timer);
            }
        }
        if (active !== requestId)
            return;
        send({ progress: 'Формируем экспорт…' });
        const snapshot = collections.map(({ id, name, modes, defaultModeId }) => ({ id, name, modes, defaultModeId }));
        regenerate = excluded => generate(snapshot, colors, external, opacityTokens, excluded);
        send(regenerate(new Set(excluded)));
    }
    catch (error) {
        send({ error: String(error) });
    }
}
figma.ui.onmessage = message => {
    const { type, requestId, excluded } = message;
    if (typeof requestId !== 'number')
        return;
    if (type === 'refresh')
        void loadColors(requestId, excluded);
    if (type === 'select' && regenerate && Array.isArray(excluded)) {
        try {
            figma.ui.postMessage(Object.assign({ requestId, filtered: true }, regenerate(new Set(excluded))));
        }
        catch (error) {
            figma.ui.postMessage({ requestId, filtered: true, error: String(error) });
        }
    }
};
function nativeExports(entries) {
    const byId = new Map();
    const used = new Set();
    const warnings = new Set();
    for (const entry of entries) {
        const variants = byId.get(entry.id) || [];
        variants.push(entry);
        byId.set(entry.id, variants);
        const key = 'tdr_' + entry.key.replace(/-/g, '_').replace(/[^a-z0-9_]/g, char => 'u' + char.charCodeAt(0).toString(16));
        entry.key = key;
        let n = 2;
        while (used.has(entry.key))
            entry.key = key + '_' + n++;
        used.add(entry.key);
    }
    function target(alias, owner) {
        const variants = byId.get(alias.id) || [];
        const result = variants.find(v => v.mode === owner.mode) || variants.find(v => v.primary) || variants[0];
        if (!result)
            throw Error('недоступная ссылка ' + alias.id);
        if (variants.length > 1 && result.mode !== owner.mode)
            warnings.add(owner.key + ': для ссылки выбран режим ' + result.mode);
        return result;
    }
    const xml = ['<?xml version="1.0" encoding="utf-8"?>', '<resources>'];
    const kt = ['import androidx.compose.ui.graphics.Color', '', 'object TdrColors {'];
    const ui = ['import UIKit', '', 'enum TdrUIColors {'];
    const swift = ['import SwiftUI', 'import UIKit', '', 'enum TdrColors {'];
    const cache = new Map();
    const pending = new Set();
    function resolve(entry) {
        const cached = cache.get(entry);
        if (cached !== undefined)
            return cached;
        if (pending.has(entry))
            throw Error('циклическая ссылка');
        pending.add(entry);
        try {
            const value = entry.value;
            let result;
            if (isAlias(value))
                result = resolve(target(value, entry));
            else if (typeof value === 'number')
                result = value;
            else if (typeof value === 'object' && 'r' in value)
                result = Object.assign({ a: 1 }, value);
            else if (typeof value === 'object' && 'color' in value) {
                const base = isAlias(value.color) ? resolve(target(value.color, entry)) : value.color;
                const alpha = isAlias(value.opacity) ? resolve(target(value.opacity, entry)) : value.opacity;
                if (typeof base === 'number' || typeof alpha !== 'number')
                    throw Error('ошибка типа');
                result = Object.assign(Object.assign({}, base), { a: alpha / 100 });
            }
            else
                throw Error('нет значения');
            cache.set(entry, result);
            return result;
        }
        finally {
            pending.delete(entry);
        }
    }
    function argb(color) {
        return [color.a, color.r, color.g, color.b].map(v => Math.round(255 * v).toString(16).padStart(2, '0')).join('').toUpperCase();
    }
    const decimal = (n) => String(Number(n.toFixed(6)));
    function ios(color) {
        return 'UIColor(red: ' + decimal(color.r) + ', green: ' + decimal(color.g) +
            ', blue: ' + decimal(color.b) + ', alpha: ' + decimal('a' in color ? color.a : 1) + ')';
    }
    for (const entry of entries) {
        if (!entry.included)
            continue;
        const { value, key } = entry;
        try {
            const resolved = resolve(entry);
            if (typeof resolved === 'number') {
                const ref = isAlias(value) && target(value, entry).key;
                const fraction = decimal(resolved / 100);
                kt.push('    val ' + key + ': Float get() = ' + (ref || fraction + 'f'));
                for (const lines of [ui, swift])
                    lines.push('    static var ' + key + ': CGFloat { ' + (ref || fraction) + ' }');
                continue;
            }
            let xmlValue = '#' + argb(resolved);
            let kotlin = 'Color(0x' + argb(resolved) + ')';
            let kit = ios(resolved);
            let swiftUI = 'Color(uiColor: ' + kit + ')';
            if (isAlias(value)) {
                const ref = target(value, entry).key;
                kotlin = kit = swiftUI = ref;
                xmlValue = '@color/' + ref;
            }
            else if (typeof value === 'object' && 'color' in value) {
                const base = value.color;
                const alpha = isAlias(value.opacity) ? target(value.opacity, entry).key : decimal(value.opacity / 100);
                const ref = isAlias(base) ? target(base, entry).key : '';
                const literalBase = isAlias(base) ? resolved : base;
                kotlin = (ref || 'Color(0x' + argb(resolved) + ')') + '.copy(alpha = ' + alpha + (isAlias(value.opacity) ? '' : 'f') + ')';
                kit = (ref || ios(literalBase)) + '.withAlphaComponent(' + alpha + ')';
                swiftUI = 'Color(uiColor: ' + (ref ? 'UIColor(' + ref + ')' : ios(literalBase)) + '.withAlphaComponent(' + alpha + '))';
            }
            xml.push('    <color name="' + key + '">' + xmlValue + '</color>');
            kt.push('    val ' + key + ': Color get() = ' + kotlin);
            ui.push('    static var ' + key + ': UIColor { ' + kit + ' }');
            swift.push('    static var ' + key + ': Color { ' + swiftUI + ' }');
        }
        catch (err) {
            warnings.add(key + ' пропущен: ' + String(err));
        }
    }
    const finish = (lines) => lines.some(line => line.startsWith('    ')) ? [...lines, '}'].join('\n') : '';
    return {
        views: xml.length > 2 ? [...xml, '</resources>'].join('\n') : '',
        compose: finish(kt), uikit: finish(ui), swiftui: finish(swift), nativeWarnings: [...warnings]
    };
}
