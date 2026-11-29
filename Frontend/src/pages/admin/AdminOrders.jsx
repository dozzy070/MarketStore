import React, { useCallback, useState, useEffect } from 'react';
import { 
  Row, Col, Card, Table, Button, Badge, Form, Alert,
  InputGroup, Modal, Dropdown
} from 'react-bootstrap';
import { 
  FaShoppingBag, 
  FaEye, 
  FaCheck, 
  FaTimes, 
  FaTruck,
  FaSearch,
  FaFilter,
  FaDownload,
  FaUser,
  FaStore,
  FaCalendar,
  FaMapMarkerAlt,
  FaPhone,
  FaEnvelope,
  FaPrint,
  FaDollarSign
} from 'react-icons/fa';
import DashboardLayout from '../../components/DashboardLayout';
import { adminAPI } from '../../services/api';
import toast from 'react-hot-toast';
import { Line, Doughnut } from 'react-chartjs-2';

function AdminOrders() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateRange, setDateRange] = useState({ start: '', end: '' });
  const [showDetails, setShowDetails] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [stats, setStats] = useState({
    total: 0,
    pending: 0,
    processing: 0,
    shipped: 0,
    delivered: 0,
    cancelled: 0,
    revenue: 0
  });

  const fetchOrders = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await adminAPI.getAllOrders();
      if (!Array.isArray(response.data)) {
        throw new Error('Unexpected response while loading orders');
      }
      const ordersData = response.data;

      setOrders(ordersData);

      // Calculate stats safely
      const calculatedStats = ordersData.reduce((acc, order) => {
        acc.total++;
        
        // Safely increment status count
        if (order.status) {
          acc[order.status] = (acc[order.status] || 0) + 1;
        }
        
        // Safely add revenue for delivered orders
        if (order.status === 'delivered' && order.total) {
          acc.revenue += parseFloat(order.total) || 0;
        }
        
        return acc;
      }, {
        total: 0,
        pending: 0,
        processing: 0,
        shipped: 0,
        delivered: 0,
        cancelled: 0,
        revenue: 0
      });

      setStats(calculatedStats);

    } catch (error) {
      console.error('Failed to load orders:', error);
      setOrders([]);
      setStats({ total: 0, pending: 0, processing: 0, shipped: 0, delivered: 0, cancelled: 0, revenue: 0 });
      setError('Failed to load orders. Please try again.');
      toast.error('Failed to load orders');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  const handleUpdateStatus = async (id, newStatus) => {
    try {
      await adminAPI.updateOrderStatus(id, newStatus);
      await fetchOrders();
      toast.success(`Order status updated to ${newStatus}`);
    } catch (error) {
      console.error('Failed to update order status:', error);
      toast.error('Failed to update status');
    }
  };

  const filteredOrders = orders.filter(order => {
    const matchesSearch = 
      String(order.id ?? '').toLowerCase().includes(search.toLowerCase()) ||
      (order.customer_name?.toLowerCase() || '').includes(search.toLowerCase()) ||
      (order.customer_email?.toLowerCase() || '').includes(search.toLowerCase());
    
    const matchesStatus = statusFilter === 'all' || order.status === statusFilter;
    
    const matchesDate = !dateRange.start || !dateRange.end || 
      (new Date(order.created_at) >= new Date(dateRange.start) &&
       new Date(order.created_at) <= new Date(dateRange.end));
    
    return matchesSearch && matchesStatus && matchesDate;
  });

  const dailyOrderCounts = Array.from({ length: 7 }, (_, index) => {
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() - (6 - index));
    const nextDay = new Date(day);
    nextDay.setDate(nextDay.getDate() + 1);
    return {
      label: day.toLocaleDateString(undefined, { weekday: 'short' }),
      count: orders.filter((order) => {
        const createdAt = new Date(order.created_at);
        return createdAt >= day && createdAt < nextDay;
      }).length
    };
  });

  const dailySalesData = {
    labels: dailyOrderCounts.map((day) => day.label),
    datasets: [{
      label: 'Orders',
      data: dailyOrderCounts.map((day) => day.count),
      borderColor: '#4361ee',
      backgroundColor: 'rgba(67, 97, 238, 0.1)',
      fill: true,
      tension: 0.4
    }]
  };

  const statusData = {
    labels: ['Pending', 'Processing', 'Shipped', 'Delivered', 'Cancelled'],
    datasets: [{
      data: [
        stats.pending || 0,
        stats.processing || 0,
        stats.shipped || 0,
        stats.delivered || 0,
        stats.cancelled || 0
      ],
      backgroundColor: ['#ffd166', '#4cc9f0', '#4361ee', '#06d6a0', '#ef476f']
    }]
  };

  if (loading) {
    return (
      <DashboardLayout>
        <div className="text-center py-5">
          <p className="text-muted mb-0">Loading orders...</p>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div>
          <h4 className="mb-1">Orders Management</h4>
          <p className="text-muted mb-0">Track and manage all marketplace orders</p>
        </div>
        <Button variant="success" onClick={() => window.open('/reports/orders', '_blank')}>
          <FaDownload className="me-2" /> Export Report
        </Button>
      </div>

      {error && (
        <Alert variant="danger" dismissible onClose={() => setError('')}>
          {error}
          <Button variant="link" className="p-0 ms-2" onClick={fetchOrders}>
            Retry
          </Button>
        </Alert>
      )}

      {/* Stats Cards */}
      <Row className="g-4 mb-4">
        <Col md={3}>
          <Card className="border-0 shadow-sm">
            <Card.Body>
              <div className="d-flex align-items-center">
                <div className="bg-primary bg-opacity-10 p-3 rounded-circle me-3">
                  <FaShoppingBag className="text-primary" />
                </div>
                <div>
                  <h6 className="text-muted mb-1">Total Orders</h6>
                  <h3 className="mb-0">{stats.total || 0}</h3>
                </div>
              </div>
            </Card.Body>
          </Card>
        </Col>
        <Col md={3}>
          <Card className="border-0 shadow-sm">
            <Card.Body>
              <div className="d-flex align-items-center">
                <div className="bg-warning bg-opacity-10 p-3 rounded-circle me-3">
                  <FaShoppingBag className="text-warning" />
                </div>
                <div>
                  <h6 className="text-muted mb-1">Pending</h6>
                  <h3 className="mb-0">{stats.pending || 0}</h3>
                </div>
              </div>
            </Card.Body>
          </Card>
        </Col>
        <Col md={3}>
          <Card className="border-0 shadow-sm">
            <Card.Body>
              <div className="d-flex align-items-center">
                <div className="bg-success bg-opacity-10 p-3 rounded-circle me-3">
                  <FaCheck className="text-success" />
                </div>
                <div>
                  <h6 className="text-muted mb-1">Delivered</h6>
                  <h3 className="mb-0">{stats.delivered || 0}</h3>
                </div>
              </div>
            </Card.Body>
          </Card>
        </Col>
        <Col md={3}>
          <Card className="border-0 shadow-sm">
            <Card.Body>
              <div className="d-flex align-items-center">
                <div className="bg-info bg-opacity-10 p-3 rounded-circle me-3">
                  <FaDollarSign className="text-info" />
                </div>
                <div>
                  <h6 className="text-muted mb-1">Revenue</h6>
                  <h3 className="mb-0">₦{(stats.revenue || 0).toLocaleString()}</h3>
                </div>
              </div>
            </Card.Body>
          </Card>
        </Col>
      </Row>

      {/* Charts Row */}
      <Row className="g-4 mb-4">
        <Col md={8}>
          <Card className="border-0 shadow-sm">
            <Card.Header className="bg-white border-0 pt-4">
              <h6 className="mb-0">Daily Orders</h6>
            </Card.Header>
            <Card.Body>
              <div style={{ height: '250px' }}>
                <Line 
                  data={dailySalesData}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } }
                  }}
                />
              </div>
            </Card.Body>
          </Card>
        </Col>
        <Col md={4}>
          <Card className="border-0 shadow-sm h-100">
            <Card.Header className="bg-white border-0 pt-4">
              <h6 className="mb-0">Order Status</h6>
            </Card.Header>
            <Card.Body>
              <div style={{ height: '200px' }}>
                <Doughnut 
                  data={statusData}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { position: 'bottom' } }
                  }}
                />
              </div>
            </Card.Body>
          </Card>
        </Col>
      </Row>

      {/* Filters */}
      <Card className="border-0 shadow-sm mb-4">
        <Card.Body>
          <Row className="g-3">
            <Col md={3}>
              <InputGroup>
                <InputGroup.Text><FaSearch /></InputGroup.Text>
                <Form.Control
                  placeholder="Search orders..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </InputGroup>
            </Col>
            <Col md={2}>
              <Form.Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="all">All Status</option>
                <option value="pending">Pending</option>
                <option value="processing">Processing</option>
                <option value="shipped">Shipped</option>
                <option value="delivered">Delivered</option>
                <option value="cancelled">Cancelled</option>
              </Form.Select>
            </Col>
            <Col md={2}>
              <Form.Control
                type="date"
                placeholder="Start Date"
                value={dateRange.start}
                onChange={(e) => setDateRange({...dateRange, start: e.target.value})}
              />
            </Col>
            <Col md={2}>
              <Form.Control
                type="date"
                placeholder="End Date"
                value={dateRange.end}
                onChange={(e) => setDateRange({...dateRange, end: e.target.value})}
              />
            </Col>
          </Row>
        </Card.Body>
      </Card>

      {/* Orders Table */}
      <Card className="border-0 shadow-sm">
        <Card.Body className="p-0">
          <Table responsive hover className="mb-0">
            <thead>
              <tr>
                <th>Order ID</th>
                <th>Customer</th>
                <th>Date</th>
                <th>Items</th>
                <th>Total</th>
                <th>Status</th>
                <th>Payment</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredOrders.length > 0 ? (
                filteredOrders.map(order => (
                  <tr key={order.id}>
                    <td>
                      <span className="fw-medium">#{String(order.id ?? '').slice(0, 8)}</span>
                    </td>
                    <td>
                      <div><FaUser className="text-muted me-2" size={12} />{order.customer_name}</div>
                      <small className="text-muted">{order.customer_email}</small>
                    </td>
                    <td>
                      <FaCalendar className="text-muted me-2" size={12} />
                      {new Date(order.created_at).toLocaleDateString()}
                    </td>
                    <td>{order.items?.length || 0} items</td>
                    <td>
                      <strong>₦{parseFloat(order.total || 0).toLocaleString()}</strong>
                    </td>
                    <td>
                      <Form.Select 
                        size="sm"
                        value={order.status || 'pending'}
                        onChange={(e) => handleUpdateStatus(order.id, e.target.value)}
                        style={{ width: '130px' }}
                      >
                        <option value="pending">Pending</option>
                        <option value="processing">Processing</option>
                        <option value="shipped">Shipped</option>
                        <option value="delivered">Delivered</option>
                        <option value="cancelled">Cancelled</option>
                      </Form.Select>
                    </td>
                    <td>
                      <Badge bg={order.payment_status === 'paid' ? 'success' : 'warning'}>
                        {order.payment_status || 'pending'}
                      </Badge>
                    </td>
                    <td>
                      <Button 
                        size="sm" 
                        variant="link" 
                        className="p-0 me-2"
                        onClick={() => {
                          setSelectedOrder(order);
                          setShowDetails(true);
                        }}
                      >
                        <FaEye />
                      </Button>
                      <Button size="sm" variant="link" className="p-0">
                        <FaPrint />
                      </Button>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="8" className="text-center py-4">
                    <p className="text-muted mb-0">No orders found</p>
                  </td>
                </tr>
              )}
            </tbody>
          </Table>
        </Card.Body>
      </Card>

      {/* Order Details Modal */}
      <Modal show={showDetails} onHide={() => setShowDetails(false)} size="lg">
        <Modal.Header closeButton>
          <Modal.Title>Order Details #{String(selectedOrder?.id ?? '').slice(0, 8)}</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {selectedOrder && (
            <>
              <Row className="mb-4">
                <Col md={6}>
                  <h6>Customer Information</h6>
                  <p><strong>Name:</strong> {selectedOrder.customer_name}</p>
                  <p><strong>Email:</strong> {selectedOrder.customer_email}</p>
                  <p><strong>Phone:</strong> {selectedOrder.customer_phone}</p>
                </Col>
                <Col md={6}>
                  <h6>Shipping Address</h6>
                  <p>{selectedOrder.shipping_address}</p>
                  <p><strong>Method:</strong> {selectedOrder.shipping_method}</p>
                </Col>
              </Row>

              <h6 className="mb-3">Order Items</h6>
              <Table size="sm" className="mb-4">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Price</th>
                    <th>Quantity</th>
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedOrder.items?.map((item, index) => (
                    <tr key={index}>
                      <td>{item.product_name}</td>
                      <td>₦{item.price?.toLocaleString()}</td>
                      <td>{item.quantity}</td>
                      <td>₦{(item.price * item.quantity).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan="3" className="text-end"><strong>Subtotal:</strong></td>
                    <td>₦{(selectedOrder.subtotal || 0).toLocaleString()}</td>
                  </tr>
                  <tr>
                    <td colSpan="3" className="text-end"><strong>Shipping:</strong></td>
                    <td>₦{(selectedOrder.shipping_cost || 0).toLocaleString()}</td>
                  </tr>
                  <tr>
                    <td colSpan="3" className="text-end"><strong>Total:</strong></td>
                    <td><strong>₦{(selectedOrder.total || 0).toLocaleString()}</strong></td>
                  </tr>
                </tfoot>
              </Table>
            </>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setShowDetails(false)}>Close</Button>
          <Button variant="primary" onClick={() => window.print()}>
            <FaPrint className="me-2" /> Print Invoice
          </Button>
        </Modal.Footer>
      </Modal>
    </DashboardLayout>
  );
}

export default AdminOrders;
