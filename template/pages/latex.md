---
title: LaTeX 公式
space: default
parent: null
createdAt: 1797919673311
updatedAt: 1797937204904
---

# 支持的 LaTeX 样式一览

DocLight 默认使用 KaTeX 排版数学公式；包含 MathJax 扩展命令的公式会自动切换至 MathJax 渲染。行内公式写成 `$...$`，块级公式写成 `$$...$$`；在可视化编辑模式下，点击任意公式即可直接修改它的 TeX 源码。

> [!TIP]
> 在公式编辑气泡中直接输入 TeX，无需填写 `$` 定界符；需要普通美元符号时使用 `\$` 转义。

## 行内公式

行内公式会跟随正文自然排版。例如一元二次方程 $ax^2 + bx + c = 0$（其中 $a \ne 0$）的求根公式为 $x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}$，欧拉恒等式是 $e^{i\pi} + 1 = 0$。

## 矩阵与行列式

矩阵使用 `matrix`、`pmatrix`、`bmatrix` 等环境。下面依次是圆括号、方括号和花括号矩阵：

$$
\begin{matrix} a & b \\ c & d \end{matrix}
\qquad
\begin{pmatrix} a & b \\ c & d \end{pmatrix}
\qquad
\begin{bmatrix} a & b \\ c & d \end{bmatrix}
$$

`vmatrix` 和 `Vmatrix` 常用于行列式与范数，`array` 还可以添加列分隔线：

$$
\begin{vmatrix} a & b \\ c & d \end{vmatrix}
\qquad
\begin{Vmatrix} a & b \\ c & d \end{Vmatrix}
\qquad
\left[
\begin{array}{cc|c}
1 & 2 & 3 \\
4 & 5 & 6
\end{array}
\right]
$$

## 多行对齐

使用 `aligned` 环境，可以按等号或任意位置对齐多行推导：

$$
\begin{aligned}
(a+b)^2 &= a^2 + 2ab + b^2 \\
(a-b)^2 &= a^2 - 2ab + b^2 \\
a^2-b^2 &= (a+b)(a-b)
\end{aligned}
$$

## 分段函数与方程组

分段函数使用 `cases` 环境，条件中的文字用 `\text{...}` 保持正文字体：

$$
f(n) =
\begin{cases}
\dfrac{n}{2}, & \text{if $n$ is even} \\[1ex]
3n+1, & \text{if $n$ is odd}
\end{cases}
$$

方程组同样可以使用 `cases`，或用 `aligned` 对齐等号：

$$
\begin{cases}
a_1x+b_1y+c_1z=d_1 \\
a_2x+b_2y+c_2z=d_2 \\
a_3x+b_3y+c_3z=d_3
\end{cases}
$$

$$
\left\{
\begin{aligned}
a_1x+b_1y+c_1z &= d_1+e_1 \\
a_2x+b_2y &= d_2 \\
a_3x+b_3y+c_3z &= d_3
\end{aligned}
\right.
$$

## 数组与表格

`array` 用 `l / c / r` 控制各列左对齐、居中或右对齐，`\hline` 绘制横线：

$$
\begin{array}{c|rr}
n & a_n & b_n \\ \hline
1 & 1.20 & -3 \\
2 & 4.50 & 7 \\
3 & 9.80 & 12
\end{array}
$$

## 分式与大型括号

连续分式可以使用 `\cfrac`，括号大小则可交给 `\left` 与 `\right` 自动调整：

$$
x = a_0 + \cfrac{1}{a_1 + \cfrac{1}{a_2 + \cfrac{1}{a_3 + \ddots}}}
$$

$$
f\left(
\frac{1 + \{x,y\}}
{\left(\dfrac{x}{y}+\dfrac{y}{x}\right)(u+1)} + a
\right)^{3/2}
$$

## 公式编号与强调

块级公式可以使用 `\tag{}` 编号，用 `\boxed{}` 加框强调：

$$
\boxed{e^{i\pi} + 1 = 0} \tag{1}
$$

$$
\sum_{k=1}^{n} k = \frac{n(n+1)}{2} \tag{2}
$$

## 数学字体

- 黑板粗体：`\mathbb{R}` → $\mathbb{R}$
- 粗体：`\mathbf{v}` → $\mathbf{v}$
- 斜体：`\mathit{f}(x)` → $\mathit{f}(x)$
- 罗马体：`\mathrm{d}x` → $\mathrm{d}x$
- 无衬线体：`\mathsf{A}` → $\mathsf{A}$
- 等宽体：`\mathtt{code}` → $\mathtt{code}$
- 花体：`\mathcal{L}` → $\mathcal{L}$
- 手写体：`\mathscr{F}` → $\mathscr{F}$
- 哥特体：`\mathfrak{g}` → $\mathfrak{g}$

## 常用符号

- 希腊字母：$\alpha,\ \beta,\ \gamma,\ \delta,\ \theta,\ \lambda,\ \mu,\ \pi,\ \sigma,\ \omega$
- 集合与逻辑：$x \in A$、$A \subseteq B$、$A \cup B$、$A \cap B$、$\forall x \in \mathbb{R}$、$\exists y$
- 关系与运算：$\le$、$\ge$、$\ne$、$\approx$、$\equiv$、$\times$、$\div$、$\pm$、$\infty$
- 箭头：$\to$、$\leftarrow$、$\Rightarrow$、$\Leftrightarrow$、$\mapsto$
- 微积分：$\partial$、$\nabla$、$\sum$、$\int$、$\lim$、$\frac{\partial f}{\partial x}$

## 物理与工程示例

高斯积分：

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
$$

质能方程、万有引力定律与薛定谔方程：

$$
E = mc^2
\qquad
F = G\frac{m_1m_2}{r^2}
$$

$$
i\hbar\frac{\partial}{\partial t}\Psi(\mathbf{r},t)
= \left[-\frac{\hbar^2}{2m}\nabla^2 + V(\mathbf{r},t)\right]\Psi(\mathbf{r},t)
$$

## MathJax 扩展

常规公式仍由 KaTeX 渲染；当公式包含 `\enclose`、延展箭头命令或 `CD` 交换图环境时，DocLight 会自动改用 MathJax。公式气泡中的实时预览与页面渲染保持一致，保存时仍会保留原始 TeX 写法。

### 长除法

`\enclose{longdiv}` 可以绘制长除号。下面的竖式同时使用 `array` 排列商、除数和每一步的余数：

$$
\require{enclose}
\begin{array}{r}
13 \\[-3pt]
4 \enclose{longdiv}{52} \\[-3pt]
\underline{4}\phantom{2} \\[-3pt]
12 \\[-3pt]
\underline{12}
\end{array}
$$

`\require{enclose}` 可以保留，也可以省略；`\enclose` 还支持其他边框与划线记号。

### 可延展箭头

`extpfeil` 扩展提供 `\xtofrom`、`\xtwoheadrightarrow`、`\xtwoheadleftarrow`、`\xmapsto`、`\xlongequal` 等命令。`\xtofrom[下方文字]{上方文字}` 会生成可随内容伸展的双向箭头：

$$
\require{extpfeil}
A \xtofrom[\text{对偶}]{\text{变换}} B
$$

行内公式同样可以使用：$A \xtofrom{\text{duality}} B$。

### 交换图

`CD` 环境用于绘制交换图，箭头可以用 `@>`、`@<`、`@V` 等符号声明，并通过重复的符号或 `=` 表示对齐关系：

$$
\begin{CD}
A @>a>> B\\
@V b V V= @VV c V\\
C @>>d> D
\end{CD}
$$

同一公式中也可以混用常规数学命令，例如 `\text{}`、上下标和矩阵。

## 参考

- [KaTeX 支持的函数](https://katex.org/docs/supported)
- [MathJax Enclose 扩展](https://docs.mathjax.org/en/latest/input/tex/extensions/enclose.html)
- [MathJax Extpfeil 扩展](https://docs.mathjax.org/en/latest/input/tex/extensions/extpfeil.html)
- [MathJax AMS-CD 扩展](https://docs.mathjax.org/en/latest/input/tex/extensions/amscd.html)
- [MathJax basic tutorial and quick reference](https://math.meta.stackexchange.com/questions/5020/mathjax-basic-tutorial-and-quick-reference)
