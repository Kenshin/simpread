var turndownPluginGfm = (function (exports) {
'use strict';

var highlightRegExp = /highlight-(?:text|source)-([a-z0-9]+)/;

function highlightedCodeBlock (turndownService) {
  turndownService.addRule('highlightedCodeBlock', {
    filter: function (node) {
      var firstChild = node.firstChild;
      return (
        node.nodeName === 'DIV' &&
        highlightRegExp.test(node.className) &&
        firstChild &&
        firstChild.nodeName === 'PRE'
      )
    },
    replacement: function (content, node, options) {
      var className = node.className || '';
      var language = (className.match(highlightRegExp) || [null, ''])[1];

      return (
        '\n\n' + options.fence + language + '\n' +
        node.firstChild.textContent +
        '\n' + options.fence + '\n\n'
      )
    }
  });
}

function strikethrough (turndownService) {
  turndownService.addRule('strikethrough', {
    filter: ['del', 's', 'strike'],
    replacement: function (content) {
      return '~' + content + '~'
    }
  });
}

var indexOf = Array.prototype.indexOf;
var every = Array.prototype.every;
var filter = Array.prototype.filter;
var rules = {};
var cachedTable = null;
var cachedLayout = null;

function getRowCells (tr) {
  return filter.call(tr.childNodes, function (n) {
    return n.nodeName === 'TH' || n.nodeName === 'TD'
  })
}

function getParentTable (node) {
  var cur = node && node.parentNode;
  while (cur) {
    if (cur.nodeName === 'TABLE') return cur
    cur = cur.parentNode;
  }
  return null
}

function getDirectTableRows (table) {
  if (!table) return []
  var rows = [];
  for (var i = 0; i < table.childNodes.length; i++) {
    var child = table.childNodes[i];
    var name = child.nodeName;
    if (name === 'TR') {
      rows.push(child);
    } else if (name === 'THEAD' || name === 'TBODY' || name === 'TFOOT') {
      for (var j = 0; j < child.childNodes.length; j++) {
        if (child.childNodes[j].nodeName === 'TR') {
          rows.push(child.childNodes[j]);
        }
      }
    }
  }
  return rows
}

function isCodeLayoutTable (table, rows) {
  var cls = table.className || '';
  if (/(^|\s)(highlight|rouge-table|syntaxhighlighter)(\s|$)/i.test(cls)) return true
  if (table.parentNode && table.parentNode.nodeName === 'FIGURE' && /highlight/i.test(table.parentNode.className || '')) {
    return true
  }
  if (!table.querySelector) return false
  if (table.querySelector('td.gutter, td.code, td.rouge-gutter, td.rouge-code')) return true
  if (rows.length === 1) {
    var cells = getRowCells(rows[0]);
    if (cells.length > 0 && every.call(cells, function (c) { return c.nodeName === 'TD' }) && table.querySelector('pre')) {
      return true
    }
  }
  return false
}

function getCellAlign (cellNode) {
  var alignMap = { left: ':--', right: '--:', center: ':-:' };
  var attr = (cellNode.getAttribute('align') || '').toLowerCase();
  var style = (cellNode.style && cellNode.style.textAlign || '').toLowerCase();
  var align = attr || style;
  return alignMap[align] || '---'
}

function getTableLayout (table) {
  if (cachedTable === table && cachedLayout) return cachedLayout

  var rows = getDirectTableRows(table);
  var occupied = [];
  var cellMap = [];
  var maxCols = 0;

  for (var r = 0; r < rows.length; r++) {
    if (!occupied[r]) occupied[r] = [];
    var cells = getRowCells(rows[r]);
    var col = 0;
    var rowMeta = [];

    for (var k = 0; k < cells.length; k++) {
      var leadingEmpty = 0;
      while (occupied[r][col]) {
        leadingEmpty++;
        col++;
      }
      var cellNode = cells[k];
      var colspan = Math.max(1, parseInt(cellNode.getAttribute('colspan'), 10) || 1);
      var rowspan = Math.max(1, parseInt(cellNode.getAttribute('rowspan'), 10) || 1);

      for (var dr = 0; dr < rowspan; dr++) {
        if (!occupied[r + dr]) occupied[r + dr] = [];
        for (var dc = 0; dc < colspan; dc++) {
          occupied[r + dr][col + dc] = true;
        }
      }

      rowMeta.push({
        node: cellNode,
        startCol: col,
        leadingEmpty: leadingEmpty,
        extraCols: colspan - 1,
        isFirst: k === 0,
        isLast: k === cells.length - 1,
        trailingEmpty: 0
      });
      col += colspan;
    }

    while (occupied[r][col]) col++;
    if (col > maxCols) maxCols = col;
    cellMap[r] = rowMeta;
  }

  for (var i = 0; i < cellMap.length; i++) {
    var list = cellMap[i];
    if (list.length > 0) {
      var last = list[list.length - 1];
      last.trailingEmpty = Math.max(0, maxCols - (last.startCol + 1 + last.extraCols));
    }
  }

  var aligns = [];
  if (cellMap[0]) {
    for (var j = 0; j < cellMap[0].length; j++) {
      var item = cellMap[0][j];
      var border = getCellAlign(item.node);
      for (var c = 0; c <= item.extraCols; c++) {
        aligns[item.startCol + c] = border;
      }
    }
  }
  for (var m = 0; m < maxCols; m++) {
    if (!aligns[m]) aligns[m] = '---';
  }

  cachedTable = table;
  cachedLayout = {
    rows: rows,
    cellMap: cellMap,
    maxCols: maxCols,
    aligns: aligns,
    isCodeLayout: isCodeLayoutTable(table, rows)
  };
  return cachedLayout
}

function findCellMeta (layout, tr, cellNode) {
  var rowIndex = indexOf.call(layout.rows, tr);
  if (rowIndex === -1) return null
  var list = layout.cellMap[rowIndex] || [];
  for (var i = 0; i < list.length; i++) {
    if (list[i].node === cellNode) return list[i]
  }
  return null
}

function sanitizeCellContent (content) {
  return content
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim()
    .replace(/\s*\n+\s*/g, '<br>')
    .replace(/(\\*)\|/g, function (match, slashes) {
      return slashes.length % 2 === 1 ? match : slashes + '\\|'
    })
}

function renderCells (parts, isFirstInRow) {
  var out = '';
  for (var i = 0; i < parts.length; i++) {
    var prefix = (isFirstInRow && i === 0) ? '| ' : ' ';
    out += prefix + parts[i] + ' |';
  }
  return out
}

rules.tableCaption = {
  filter: 'caption',
  replacement: function (content) {
    var text = content.trim();
    return text ? text + '\n\n' : ''
  }
};

rules.tableCell = {
  filter: ['th', 'td'],
  replacement: function (content, node) {
    var cleaned = sanitizeCellContent(content);
    var table = getParentTable(node);
    var tr = node.parentNode;
    if (!table || !tr) return cell(cleaned, node)

    var layout = getTableLayout(table);
    var meta = findCellMeta(layout, tr, node);
    if (!meta) return cell(cleaned, node)

    var parts = [];
    for (var i = 0; i < meta.leadingEmpty; i++) parts.push('');
    parts.push(cleaned);
    for (var j = 0; j < meta.extraCols; j++) parts.push('');
    if (meta.isLast) {
      for (var k = 0; k < meta.trailingEmpty; k++) parts.push('');
    }
    return renderCells(parts, meta.isFirst)
  }
};

rules.tableRow = {
  filter: 'tr',
  replacement: function (content, node) {
    var table = getParentTable(node);
    var layout = table ? getTableLayout(table) : null;
    var rowContent = content;

    if (!rowContent && layout && layout.maxCols > 0) {
      var emptyParts = [];
      for (var e = 0; e < layout.maxCols; e++) emptyParts.push('');
      rowContent = renderCells(emptyParts, true);
    }

    var borderCells = '';
    if (layout && layout.rows[0] === node && layout.maxCols > 0) {
      borderCells = renderCells(layout.aligns, true);
    }
    return '\n' + rowContent + (borderCells ? '\n' + borderCells : '')
  }
};

function shouldConvertTable (node, options) {
  if (!node || node.nodeName !== 'TABLE') return false
  if (options && options.table === 'html') return false
  if (getParentTable(node)) return false
  var layout = getTableLayout(node);
  return !layout.isCodeLayout && layout.rows.length > 0 && layout.maxCols > 0
}

rules.table = {
  filter: function (node, options) {
    return shouldConvertTable(node, options)
  },

  replacement: function (content) {
    content = content.replace(/\|\n\n+\|/g, '|\n|').replace(/\n{3,}/g, '\n\n');
    return '\n\n' + content.trim() + '\n\n'
  }
};

rules.tableSection = {
  filter: ['thead', 'tbody', 'tfoot'],
  replacement: function (content) {
    return content
  }
};

function cell (content, node) {
  var cells = getRowCells(node.parentNode);
  var index = indexOf.call(cells, node);
  var prefix = ' ';
  if (index === 0) prefix = '| ';
  return prefix + content + ' |'
}

function tables (turndownService) {
  turndownService.keep(function (node, options) {
    return node.nodeName === 'TABLE' && !shouldConvertTable(node, options)
  });
  for (var key in rules) turndownService.addRule(key, rules[key]);
}

function taskListItems (turndownService) {
  turndownService.addRule('taskListItems', {
    filter: function (node) {
      return node.type === 'checkbox' && node.parentNode.nodeName === 'LI'
    },
    replacement: function (content, node) {
      return (node.checked ? '[x]' : '[ ]') + ' '
    }
  });
}

function gfm (turndownService) {
  turndownService.use([
    highlightedCodeBlock,
    strikethrough,
    tables,
    taskListItems
  ]);
}

exports.gfm = gfm;
exports.highlightedCodeBlock = highlightedCodeBlock;
exports.strikethrough = strikethrough;
exports.tables = tables;
exports.taskListItems = taskListItems;

return exports;

}({}));

module.exports = turndownPluginGfm;