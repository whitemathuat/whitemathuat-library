// Nút lọc "Tất cả / Truyện / Phim" và nút xếp "Mới thêm" / "A → Z" ở trang thư viện (books/index.html).
// Thứ tự đã được tính sẵn lúc dựng trang (tools/build_library.js): mỗi thẻ có
// data-type ("truyen"/"phim"), data-new (vị trí khi xếp "Mới thêm") và data-az (vị trí khi xếp theo tên).
// Ở đây chỉ việc ẩn/hiện và xếp lại các thẻ theo đó. Lọc và xếp dùng được cùng lúc.
// Script thường (không phải module) để mở trực tiếp file trên máy vẫn chạy.
(function () {
  var SORT_KEY = "library-sort"; // máy này nhớ kiểu xếp đã chọn
  var FILTER_KEY = "library-filter"; // ... và mục lọc đã chọn
  var grid = document.getElementById("book-grid");
  var empty = document.getElementById("grid-empty");
  var sortButtons = document.querySelectorAll(".sort button");
  var filterButtons = document.querySelectorAll(".filter button");
  if (!grid) return;

  function cards() {
    return Array.prototype.slice.call(grid.querySelectorAll(".card[data-new]"));
  }

  function press(buttons, attr, value) {
    buttons.forEach(function (btn) {
      btn.setAttribute("aria-pressed", String(btn.getAttribute(attr) === value));
    });
  }

  function sortBy(mode) {
    var list = cards();
    list.sort(function (a, b) {
      return Number(a.getAttribute("data-" + mode)) - Number(b.getAttribute("data-" + mode));
    });
    list.forEach(function (card) { grid.appendChild(card); });
    press(sortButtons, "data-sort", mode);
  }

  // "all" = hiện hết; "truyen"/"phim" = chỉ hiện thẻ cùng loại
  function filterBy(type) {
    var shown = 0;
    cards().forEach(function (card) {
      var show = type === "all" || card.getAttribute("data-type") === type;
      card.hidden = !show;
      if (show) shown += 1;
    });
    if (empty) empty.hidden = shown > 0;
    press(filterButtons, "data-filter", type);
  }

  function remember(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* trình duyệt chặn thì thôi */ }
  }

  sortButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      sortBy(btn.getAttribute("data-sort"));
      remember(SORT_KEY, btn.getAttribute("data-sort"));
    });
  });
  filterButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      filterBy(btn.getAttribute("data-filter"));
      remember(FILTER_KEY, btn.getAttribute("data-filter"));
    });
  });

  var savedSort = null;
  var savedFilter = null;
  try {
    savedSort = localStorage.getItem(SORT_KEY);
    savedFilter = localStorage.getItem(FILTER_KEY);
  } catch (e) { /* không đọc được thì dùng mặc định */ }
  if (savedSort === "az") sortBy("az");
  if (savedFilter === "truyen" || savedFilter === "phim") filterBy(savedFilter);
})();
